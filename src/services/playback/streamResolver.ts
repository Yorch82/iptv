import { buildXtreamStreamUrl, normalizeServerUrl } from '../../data/sources/xtreamClient';
import { AppError } from '../../domain/errors';
import type {
  CatalogItemRecord,
  EpisodeRecord,
  ListRecord,
  SecretXtream,
} from '../../domain/models';
import { getDisplayHost, isHttpUrl } from '../../domain/text';
import { buildProxyUrl } from '../proxyUrl';

export type StreamType = 'hls' | 'mpegts' | 'native';

export type PlaybackTarget =
  | { kind: 'live' | 'movie'; item: CatalogItemRecord }
  | { kind: 'episode'; episode: EpisodeRecord };

export interface ResolvedStream {
  /** URL del proxy local lista para el motor (HLS con reescritura, TS/MP4 con Range). */
  url: string;
  /** Motor recomendado según contenedor/extensión. */
  type: StreamType;
  /** true si es un stream en directo (sin barra de progreso ni duración). */
  live: boolean;
  /** Host del origen, seguro para mostrar (nunca incluye credenciales). */
  displayOrigin: string;
  /** Extensión detectada (mkv, mp4, ts, m3u8…), útil para mensajes de error. */
  extension: string | null;
}

export interface ResolveStreamOptions {
  proxyBase?: string;
  token?: string;
  /** Fuerza el motor tras inspeccionar el contenido real (p. ej. MPEG-TS sin extensión). */
  forceType?: StreamType;
}

const HLS_EXTENSIONS = new Set(['m3u8']);
const MPEGTS_EXTENSIONS = new Set(['ts', 'mpegts', 'm2ts']);
const EXTENSION_RE = /\.([a-z0-9]{1,8})$/i;

export function extensionFromUrl(rawUrl: string): string | null {
  const clean = rawUrl.split(/[?#]/, 1)[0] ?? rawUrl;
  const match = EXTENSION_RE.exec(clean);
  return match?.[1]?.toLowerCase() ?? null;
}

export function detectStreamType(
  rawUrl: string,
  extensionHint?: string | null,
): { type: StreamType; extension: string | null } {
  const hint = extensionHint?.replace(/^\./, '').trim().toLowerCase() || '';
  const extension = hint || extensionFromUrl(rawUrl) || null;

  if (extension && HLS_EXTENSIONS.has(extension)) return { type: 'hls', extension };
  if (extension && MPEGTS_EXTENSIONS.has(extension)) return { type: 'mpegts', extension };

  // Algunas URLs no traen extensión limpia (parámetros, rutas Xtream…): heurística por texto.
  const lower = rawUrl.toLowerCase();
  if (lower.includes('.m3u8')) return { type: 'hls', extension: extension ?? 'm3u8' };
  return { type: 'native', extension };
}

/**
 * Indica si un stream debe inspeccionarse antes de elegir motor: ocurre con URLs sin
 * extensión (o con extensión desconocida) que el resolutor clasificaría como vídeo nativo.
 */
export function needsStreamSniff(stream: Pick<ResolvedStream, 'type' | 'extension'>): boolean {
  if (stream.type !== 'native') return false;
  if (!stream.extension) return true;
  return stream.extension === 'php' || stream.extension === 'm3u';
}

/**
 * Convierte un elemento del catálogo (M3U o Xtream) en una URL reproducible a través del proxy local.
 * No registra ni devuelve en errores la URL original con credenciales.
 */
export function resolveStream(params: {
  list: ListRecord;
  target: PlaybackTarget;
  secret?: SecretXtream | null;
  options?: ResolveStreamOptions;
}): ResolvedStream {
  const { list, target, secret, options = {} } = params;
  let rawUrl: string | null = null;
  let userAgent = '';
  let referrer = '';
  let extensionHint: string | null = null;
  let live = target.kind === 'live';

  if (list.sourceType === 'xtream') {
    if (!secret) {
      throw new AppError(
        'VAULT_LOCKED',
        'Desbloquea la caja fuerte para reproducir contenido de tu servidor Xtream.',
      );
    }
    const server = normalizeServerUrl(secret.server);

    if (target.kind === 'episode') {
      const episode = target.episode;
      if (!episode.xtreamEpisodeId) {
        throw new AppError('UNKNOWN', 'Este episodio no tiene identificador de Xtream.');
      }
      extensionHint = episode.containerExt || 'mp4';
      rawUrl = buildXtreamStreamUrl(
        server,
        secret.username,
        secret.password,
        'series',
        episode.xtreamEpisodeId,
        extensionHint,
      );
      live = false;
    } else {
      const item = target.item;
      if (!item.xtreamStreamId) {
        throw new AppError('UNKNOWN', 'Este elemento no tiene identificador de Xtream.');
      }
      // `xtreamKind` conserva el endpoint original aunque el grupo se haya reclasificado.
      const endpoint = item.xtreamKind ?? (target.kind === 'live' ? 'live' : 'movie');
      extensionHint = item.containerExt || (endpoint === 'live' ? 'ts' : 'mp4');
      rawUrl = buildXtreamStreamUrl(
        server,
        secret.username,
        secret.password,
        endpoint,
        item.xtreamStreamId,
        extensionHint,
      );
      live = endpoint === 'live';
    }
  } else if (target.kind === 'episode') {
    const episode = target.episode;
    if (!episode.streamUrl) {
      throw new AppError('UNKNOWN', 'Este episodio no tiene URL de reproducción.');
    }
    rawUrl = episode.streamUrl;
    userAgent = episode.httpUserAgent || '';
    referrer = episode.httpReferrer || '';
    extensionHint = episode.containerExt;
    live = false;
  } else {
    const item = target.item;
    if (!item.streamUrl) {
      throw new AppError('UNKNOWN', 'Este elemento no tiene URL de reproducción.');
    }
    rawUrl = item.streamUrl;
    userAgent = item.httpUserAgent || '';
    referrer = item.httpReferrer || '';
    extensionHint = item.containerExt;
    live = target.kind === 'live';
  }

  const cleaned = rawUrl.trim();
  if (!cleaned || !isHttpUrl(cleaned)) {
    throw new AppError(
      'UNKNOWN',
      'La URL del stream no es válida o usa un protocolo no soportado por el navegador.',
    );
  }

  const detected = detectStreamType(cleaned, extensionHint);
  const type = options.forceType ?? detected.type;
  const extension =
    options.forceType === 'hls'
      ? 'm3u8'
      : options.forceType === 'mpegts' && !detected.extension
        ? 'ts'
        : detected.extension;
  const url = buildProxyUrl(cleaned, {
    base: options.proxyBase,
    token: options.token,
    userAgent: userAgent || undefined,
    referrer: referrer || undefined,
    hls: type === 'hls' ? true : undefined,
  });

  return {
    url,
    type,
    live,
    displayOrigin: getDisplayHost(cleaned) || 'servidor de la lista',
    extension,
  };
}
