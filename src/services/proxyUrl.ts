export interface ProxyUrlOptions {
  /** Base del proxy. Por defecto "/proxy" (mismo origen que la PWA). */
  base?: string;
  token?: string;
  /** "list" desactiva la reescritura de playlists HLS (para descargar listas M3U). */
  mode?: 'list';
  /** Fuerza el intento de reescritura HLS aunque la URL no acabe en .m3u8. */
  hls?: boolean;
  userAgent?: string;
  referrer?: string;
}

/** Construye la URL del proxy local para una URL remota. */
export function buildProxyUrl(targetUrl: string, options: ProxyUrlOptions = {}): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (options.mode === 'list') params.set('mode', 'list');
  if (options.hls) params.set('hls', '1');
  if (options.userAgent) params.set('ua', options.userAgent);
  if (options.referrer) params.set('ref', options.referrer);
  if (options.token) params.set('token', options.token);
  const base = options.base ?? '/proxy';
  return `${base}?${params.toString()}`;
}
