import { AppError } from '../../domain/errors';
import { buildProxyUrl } from '../../services/proxyUrl';

export type XtreamRaw = Record<string, unknown>;

export interface XtreamCategory {
  id: string;
  name: string;
}

export interface XtreamClientOptions {
  fetchImpl?: typeof fetch;
  proxyBase?: string;
  timeoutMs?: number;
  token?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** Normaliza la URL del servidor Xtream (añade http:// si falta, quita /player_api.php y barras finales). */
export function normalizeServerUrl(raw: string): string {
  let value = raw.trim();
  if (!value) throw new AppError('UNKNOWN', 'Introduce la URL del servidor Xtream.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppError('UNKNOWN', 'La URL del servidor Xtream no es válida.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('UNKNOWN', 'El servidor Xtream debe empezar por http:// o https://.');
  }

  url.username = '';
  url.password = '';
  url.hash = '';
  let pathname = url.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/player_api\.php$/i, '');
  return `${url.origin}${pathname}`;
}

export function buildXtreamApiUrl(
  server: string,
  username: string,
  password: string,
  action?: string,
  extraParams?: Record<string, string>,
): string {
  const params = new URLSearchParams({ username, password });
  if (action) params.set('action', action);
  if (extraParams) {
    for (const [key, value] of Object.entries(extraParams)) params.set(key, value);
  }
  return `${server}/player_api.php?${params.toString()}`;
}

export function buildXtreamStreamUrl(
  server: string,
  username: string,
  password: string,
  kind: 'live' | 'movie' | 'series',
  id: string,
  extension: string,
): string {
  const ext = extension.replace(/^\./, '') || (kind === 'live' ? 'ts' : 'mp4');
  return `${server}/${kind}/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${encodeURIComponent(id)}.${ext}`;
}

export function xtreamString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function mapHttpError(status: number): AppError {
  if (status === 408 || status === 504) return new AppError('TIMEOUT');
  if (status === 401 || status === 403) return new AppError('AUTH');
  if (status === 502 || status === 503) return new AppError('NETWORK');
  return new AppError('HTTP', `El servidor respondió con un error (HTTP ${status}).`, status);
}

function isAuthRejected(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const userInfo = (payload as Record<string, unknown>).user_info;
  if (!userInfo || typeof userInfo !== 'object') return false;
  const auth = (userInfo as Record<string, unknown>).auth;
  return auth === 0 || auth === '0' || auth === false || auth === 'false';
}

function assertArray(payload: unknown, action: string): unknown[] {
  if (isAuthRejected(payload)) throw new AppError('AUTH');
  if (!Array.isArray(payload)) {
    throw new AppError('INVALID_FORMAT', `El servidor Xtream devolvió un formato inesperado en «${action}».`);
  }
  return payload;
}

/** Cliente mínimo de la API Xtream Codes. Todas las peticiones salen por el proxy local. */
export class XtreamClient {
  private readonly fetchImpl: typeof fetch;
  private readonly proxyBase: string;
  private readonly timeoutMs: number;
  private readonly token: string | undefined;

  constructor(
    private readonly config: { server: string; username: string; password: string },
    options: XtreamClientOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.proxyBase = options.proxyBase ?? '/proxy';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.token = options.token || undefined;
  }

  private async request(action?: string, extraParams?: Record<string, string>): Promise<unknown> {
    const target = buildXtreamApiUrl(
      this.config.server,
      this.config.username,
      this.config.password,
      action,
      extraParams,
    );
    const proxyUrl = buildProxyUrl(target, { base: this.proxyBase, mode: 'list', token: this.token });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(proxyUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
    } catch {
      if (timedOut) throw new AppError('TIMEOUT');
      throw new AppError('NETWORK');
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw mapHttpError(response.status);
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      if (timedOut) throw new AppError('TIMEOUT');
      throw new AppError('NETWORK');
    }

    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AppError('INVALID_FORMAT', 'El servidor Xtream no devolvió una respuesta JSON válida.');
    }
  }

  /** Comprueba credenciales con la llamada base de player_api.php. */
  async getAccountInfo(): Promise<void> {
    const payload = await this.request();
    if (typeof payload === 'string') {
      throw new AppError('INVALID_FORMAT', 'El servidor Xtream no devolvió una respuesta JSON válida.');
    }
    if (isAuthRejected(payload)) throw new AppError('AUTH');
  }

  private async getCategoriesAction(action: string): Promise<XtreamCategory[]> {
    const payload = assertArray(await this.request(action), action);
    const categories: XtreamCategory[] = [];
    payload.forEach((raw) => {
      if (!raw || typeof raw !== 'object') return;
      const row = raw as XtreamRaw;
      const id = xtreamString(row.category_id ?? row.id);
      const name = xtreamString(row.category_name ?? row.name).trim() || 'Sin categoría';
      if (id) categories.push({ id, name });
    });
    return categories;
  }

  getLiveCategories(): Promise<XtreamCategory[]> {
    return this.getCategoriesAction('get_live_categories');
  }

  getVodCategories(): Promise<XtreamCategory[]> {
    return this.getCategoriesAction('get_vod_categories');
  }

  getSeriesCategories(): Promise<XtreamCategory[]> {
    return this.getCategoriesAction('get_series_categories');
  }

  private async getListAction(action: string): Promise<XtreamRaw[]> {
    const payload = assertArray(await this.request(action), action);
    return payload.filter((row): row is XtreamRaw => Boolean(row) && typeof row === 'object');
  }

  getLiveStreams(): Promise<XtreamRaw[]> {
    return this.getListAction('get_live_streams');
  }

  getVodStreams(): Promise<XtreamRaw[]> {
    return this.getListAction('get_vod_streams');
  }

  getSeries(): Promise<XtreamRaw[]> {
    return this.getListAction('get_series');
  }

  /** Detalle de una serie con sus episodios (se llama de forma perezosa desde la ficha). */
  async getSeriesInfo(seriesId: string): Promise<unknown> {
    return this.request('get_series_info', { series_id: seriesId });
  }
}
