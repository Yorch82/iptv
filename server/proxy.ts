import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { rewriteHlsPlaylist, type MapProxyUrl } from './hlsRewrite';
import { isHttpUrlString, sanitizeHeaderValue } from './security';

export interface ProxyConfig {
  /** Si está definido, las peticiones deben incluir ?token=… (útil si se expone en LAN). */
  token?: string;
  fetchImpl?: typeof fetch;
  upstreamTimeoutMs?: number;
  publicBasePath?: string;
}

const MAX_URL_LENGTH = 8192;
const MAX_HLS_PLAYLIST_BYTES = 5 * 1024 * 1024;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 20_000;

function applyCors(res: ExpressResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Type, Content-Length, Content-Range, Accept-Ranges, Cache-Control',
  );
}

function sendJsonError(res: ExpressResponse, status: number, code: string, extra?: Record<string, unknown>): void {
  if (res.headersSent || res.destroyed) {
    if (!res.writableEnded) res.end();
    return;
  }
  res.status(status).json({ error: code, ...extra });
}

function buildProxyPath(
  targetUrl: string,
  basePath: string,
  extra: { token?: string; ua?: string; ref?: string; hls?: boolean },
): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (extra.hls) params.set('hls', '1');
  if (extra.ua) params.set('ua', extra.ua);
  if (extra.ref) params.set('ref', extra.ref);
  if (extra.token) params.set('token', extra.token);
  return `${basePath}?${params.toString()}`;
}

function parseTargetUrl(rawUrl: string): { url: URL; authHeader?: string } | null {
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) return null;
  if (!isHttpUrlString(rawUrl)) return null;
  try {
    const url = new URL(rawUrl);
    let authHeader: string | undefined;
    if (url.username || url.password) {
      // fetch() de Node rechaza URLs con credenciales embebidas: las convertimos en Basic Auth.
      const user = decodeURIComponent(url.username);
      const pass = decodeURIComponent(url.password);
      authHeader = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
      url.username = '';
      url.password = '';
    }
    url.hash = '';
    return { url, authHeader };
  } catch {
    return null;
  }
}

function getUpstreamHeader(headers: Headers, name: string): string | undefined {
  return sanitizeHeaderValue(headers.get(name) ?? undefined, 1024);
}

/**
 * Handler del proxy local. Reenvía cualquier URL http(s) en streaming, con Range,
 * CORS y reescritura de playlists HLS. No registra URLs ni credenciales.
 */
export function createProxyHandler(config: ProxyConfig = {}) {
  const fetchImpl = config.fetchImpl ?? ((...args) => fetch(...args));
  const timeoutMs = config.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const basePath = config.publicBasePath ?? '/proxy';

  return async function proxyHandler(req: ExpressRequest, res: ExpressResponse): Promise<void> {
    applyCors(res);

    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range, If-Range, Content-Type, Accept');
      res.setHeader('Access-Control-Max-Age', '86400');
      res.status(204).end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD, OPTIONS');
      sendJsonError(res, 405, 'method_not_allowed');
      return;
    }

    let incoming: URL;
    try {
      incoming = new URL(req.originalUrl, 'http://butaca.local');
    } catch {
      sendJsonError(res, 400, 'bad_request');
      return;
    }

    const tokenFromQuery = incoming.searchParams.get('token') ?? undefined;
    if (config.token && tokenFromQuery !== config.token) {
      sendJsonError(res, 403, 'forbidden');
      return;
    }

    const parsedTarget = parseTargetUrl(incoming.searchParams.get('url') ?? '');
    if (!parsedTarget) {
      sendJsonError(res, 400, 'invalid_url');
      return;
    }

    const ua = sanitizeHeaderValue(incoming.searchParams.get('ua') ?? undefined, 512);
    const ref = sanitizeHeaderValue(incoming.searchParams.get('ref') ?? undefined, 1024);
    const mode = incoming.searchParams.get('mode');
    const forceHls = incoming.searchParams.get('hls') === '1';

    const upstreamHeaders: Record<string, string> = {
      accept: '*/*',
      'accept-encoding': 'identity',
      'user-agent': ua ?? 'Butaca/0.1',
    };
    if (ref) upstreamHeaders.referer = ref;
    if (parsedTarget.authHeader) upstreamHeaders.authorization = parsedTarget.authHeader;

    const rangeHeader = sanitizeHeaderValue(
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      128,
    );
    if (rangeHeader) upstreamHeaders.range = rangeHeader;
    const ifRangeHeader = sanitizeHeaderValue(
      typeof req.headers['if-range'] === 'string' ? req.headers['if-range'] : undefined,
      256,
    );
    if (ifRangeHeader) upstreamHeaders['if-range'] = ifRangeHeader;

    const controller = new AbortController();
    let headerTimedOut = false;
    let clientClosed = false;
    const onResponseClose = (): void => {
      if (!res.writableEnded) {
        clientClosed = true;
        controller.abort();
      }
    };
    res.on('close', onResponseClose);

    const headerTimer = setTimeout(() => {
      headerTimedOut = true;
      controller.abort();
    }, timeoutMs);

    let upstream: Response;
    try {
      upstream = await fetchImpl(parsedTarget.url.toString(), {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch {
      clearTimeout(headerTimer);
      res.off('close', onResponseClose);
      if (clientClosed) {
        if (!res.writableEnded) res.end();
      } else if (headerTimedOut) {
        sendJsonError(res, 504, 'timeout');
      } else {
        sendJsonError(res, 502, 'upstream_unreachable');
      }
      return;
    }
    clearTimeout(headerTimer);

    // Errores HTTP del origen: se propaga el código, sin reenviar el cuerpo ni detalles.
    if (!upstream.ok) {
      const status = upstream.status;
      void upstream.body?.cancel().catch(() => undefined);
      res.off('close', onResponseClose);
      sendJsonError(res, status, 'upstream_error', { status });
      return;
    }

    const finalUrl = upstream.url || parsedTarget.url.toString();
    const contentType = upstream.headers.get('content-type') ?? '';
    let pathname = '';
    try {
      pathname = new URL(finalUrl).pathname.toLowerCase();
    } catch {
      pathname = '';
    }

    const hlsCandidate =
      req.method !== 'HEAD' &&
      mode !== 'list' &&
      (forceHls || /mpegurl/i.test(contentType) || pathname.endsWith('.m3u8'));

    if (hlsCandidate) {
      const declaredLength = Number(upstream.headers.get('content-length'));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_HLS_PLAYLIST_BYTES) {
        void upstream.body?.cancel().catch(() => undefined);
        res.off('close', onResponseClose);
        sendJsonError(res, 502, 'playlist_too_large');
        return;
      }

      let text: string;
      try {
        text = await upstream.text();
      } catch {
        res.off('close', onResponseClose);
        if (clientClosed) {
          if (!res.writableEnded) res.end();
        } else {
          sendJsonError(res, 502, 'upstream_unreachable');
        }
        return;
      }

      if (Buffer.byteLength(text) > MAX_HLS_PLAYLIST_BYTES) {
        res.off('close', onResponseClose);
        sendJsonError(res, 502, 'playlist_too_large');
        return;
      }

      if (text.includes('#EXT-X')) {
        const mapUrl: MapProxyUrl = (absoluteUrl, kind) =>
          buildProxyPath(absoluteUrl, basePath, {
            token: config.token,
            ua,
            ref,
            hls: kind === 'variant',
          });
        const rewritten = rewriteHlsPlaylist(text, finalUrl, mapUrl);
        res.off('close', onResponseClose);
        res
          .status(200)
          .set({
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          .send(rewritten);
        return;
      }

      // No era HLS de verdad (p. ej. lista M3U de canales servida como mpegurl): se devuelve tal cual.
      res.off('close', onResponseClose);
      res
        .status(upstream.status)
        .set({
          'Content-Type': sanitizeHeaderValue(contentType, 128) ?? 'audio/x-mpegurl; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        .send(text);
      return;
    }

    // Respuesta binaria / streaming: se reenvía sin bufferizar.
    res.status(upstream.status);

    const passthroughHeaders = ['content-type', 'content-range', 'accept-ranges', 'last-modified', 'etag', 'cache-control'];
    for (const name of passthroughHeaders) {
      const value = getUpstreamHeader(upstream.headers, name);
      if (value) res.setHeader(name, value);
    }

    // fetch descomprime automáticamente; solo se reenvía content-length si no había compresión.
    const upstreamEncoding = upstream.headers.get('content-encoding');
    const upstreamLength = getUpstreamHeader(upstream.headers, 'content-length');
    if (upstreamLength && !upstreamEncoding) res.setHeader('content-length', upstreamLength);

    if (req.method === 'HEAD' || !upstream.body) {
      void upstream.body?.cancel().catch(() => undefined);
      res.off('close', onResponseClose);
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(
      upstream.body as unknown as NodeReadableStream<Uint8Array>,
    );
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    res.on('close', () => {
      if (!nodeStream.destroyed) nodeStream.destroy();
    });
    res.on('finish', () => {
      res.off('close', onResponseClose);
    });
    nodeStream.pipe(res);
  };
}
