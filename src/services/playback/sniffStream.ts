/**
 * Detección del tipo real de un stream cuando la URL no trae una extensión fiable.
 *
 * Muchas listas IPTV sirven canales en directo con URLs sin extensión
 * (p. ej. `http://host/live/usuario/clave/2401`) que devuelven MPEG-TS (`video/mp2t`),
 * HLS (`#EXTM3U`) o vídeo progresivo. Se pide al proxy un pequeño rango inicial y se
 * inspeccionan Content-Type y los primeros bytes antes de crear el motor de reproducción.
 */

export type SniffedStreamKind = 'hls' | 'mpegts' | 'native';

/** Clasifica un stream a partir de su Content-Type y sus primeros bytes. */
export function sniffStreamKindFromSample(
  contentType: string,
  head: Uint8Array,
): SniffedStreamKind | null {
  const ct = contentType.toLowerCase();
  const prefix = new TextDecoder('utf-8')
    .decode(head.subarray(0, 640))
    .replace(/^\uFEFF/, '')
    .trimStart();

  if (ct.includes('mpegurl') || prefix.startsWith('#EXTM3U')) return 'hls';
  if (ct.includes('video/mp2t') || ct.includes('mp2t') || ct.includes('mpegts') || head[0] === 0x47) {
    return 'mpegts';
  }
  if (
    ct.includes('video/mp4') ||
    ct.includes('matroska') ||
    ct.includes('webm') ||
    ct.includes('video/') ||
    /ftyp|webm|matroska/i.test(prefix.slice(0, 64))
  ) {
    return 'native';
  }
  return null;
}

export interface SniffOptions {
  /** Señal para cancelar la sonda si el usuario cierra o cambia de contenido. */
  signal?: AbortSignal;
  /** Tiempo máximo de espera de la sonda (ms). */
  timeoutMs?: number;
}

/**
 * Pide al proxy los primeros bytes de un stream y devuelve el motor adecuado.
 * Devuelve null si no se pudo determinar (error de red, HTML de error, formato desconocido).
 */
export async function sniffStreamKind(
  proxyUrl: string,
  options: SniffOptions = {},
): Promise<SniffedStreamKind | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 6000);
  const onAbort = (): void => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const response = await fetch(proxyUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-4095' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    const contentType = response.headers.get('content-type') ?? '';
    const reader = response.body?.getReader();
    let head = new Uint8Array(0);
    if (reader) {
      const first = await reader.read();
      if (!first.done && first.value) head = first.value.subarray(0, 1024);
      void reader.cancel().catch(() => undefined);
    } else {
      const buffer = await response.arrayBuffer();
      head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
    }
    return sniffStreamKindFromSample(contentType, head);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
    controller.abort();
  }
}
