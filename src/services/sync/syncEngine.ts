import { cleanupGenerationsExcept, deleteGeneration } from '../../data/db/catalogRepo';
import { db } from '../../data/db/database';
import { looksLikeNonPlaylist, M3uStreamParser, type M3uEntry } from '../../data/parsers/m3u';
import {
  normalizeServerUrl,
  XtreamClient,
  type XtreamRaw,
} from '../../data/sources/xtreamClient';
import { pickHeaderEpgUrl } from '../../domain/epg';
import { AppError, errorToInfo, toAppError } from '../../domain/errors';
import type { ListCounts } from '../../domain/models';
import { formatBytes } from '../../domain/text';
import { buildProxyUrl } from '../proxyUrl';
import { CatalogBuilder, type BufferBatch } from './catalogBuilder';
import type { SyncJob, SyncProgress, SyncResult, SyncSource } from './types';

export interface SyncDeps {
  fetchImpl?: typeof fetch;
  proxyBase?: string;
  now?: () => Date;
  headerTimeoutMs?: number;
  stallTimeoutMs?: number;
}

const BATCH_SIZE = 800;
const FILE_CHUNK_SIZE = 256 * 1024;
const XTREAM_CHUNK_SIZE = 1_500;
const DEFAULT_HEADER_TIMEOUT_MS = 30_000;
const DEFAULT_STALL_TIMEOUT_MS = 30_000;
const XTREAM_REQUEST_TIMEOUT_MS = 30_000;

function httpStatusError(status: number): AppError {
  if (status === 408 || status === 504) return new AppError('TIMEOUT');
  if (status === 502 || status === 503) return new AppError('NETWORK');
  return new AppError('HTTP', `El servidor respondió con un error (HTTP ${status}).`, status);
}

function emptyFormatError(firstNonEmptyLine: string): AppError {
  if (looksLikeNonPlaylist(firstNonEmptyLine)) {
    return new AppError(
      'INVALID_FORMAT',
      'El servidor devolvió HTML, JSON o XML en lugar de una lista M3U válida.',
    );
  }
  return new AppError('INVALID_FORMAT', 'No se encontraron entradas #EXTINF con URL en la lista.');
}

/** Decodifica UTF-8 (con o sin BOM) y cae a Windows-1252 si el archivo no es UTF-8 válido. */
export function decodePlaylistBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

async function writeBatch(batch: BufferBatch): Promise<void> {
  if (batch.items.length === 0 && batch.episodes.length === 0) return;
  await db.transaction('rw', [db.items, db.episodes], async () => {
    if (batch.items.length > 0) await db.items.bulkPut(batch.items);
    if (batch.episodes.length > 0) await db.episodes.bulkPut(batch.episodes);
  });
}

class M3uIngestor {
  private readonly parser = new M3uStreamParser();
  private readonly pending: M3uEntry[] = [];
  entryCount = 0;

  constructor(private readonly builder: CatalogBuilder) {}

  async feed(text: string): Promise<void> {
    const entries = this.parser.push(text);
    if (entries.length === 0) return;
    this.entryCount += entries.length;
    for (const entry of entries) {
      this.pending.push(entry);
      if (this.pending.length >= BATCH_SIZE) await this.flush();
    }
  }

  async finish(): Promise<void> {
    const tail = this.parser.finish();
    if (tail.length > 0) {
      this.entryCount += tail.length;
      for (const entry of tail) this.pending.push(entry);
    }
    await this.flush();
  }

  private async flush(): Promise<void> {
    if (this.pending.length === 0) return;
    const entries = this.pending.splice(0, this.pending.length);
    const batch = this.builder.ingestM3uEntries(entries);
    await writeBatch(batch);
  }

  get firstNonEmptyLine(): string {
    return this.parser.result.firstNonEmptyLine;
  }

  /** URL de guía XMLTV declarada en la cabecera de la lista, si existe. */
  get epgUrl(): string | null {
    return pickHeaderEpgUrl(this.parser.result.header.attrs);
  }
}

function readChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new AppError('TIMEOUT')), timeoutMs);
    reader.read().then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      () => {
        clearTimeout(timer);
        reject(new AppError('NETWORK'));
      },
    );
  });
}

// -----------------------------------------------------------------------------
// M3U por URL
// -----------------------------------------------------------------------------

async function ingestM3uUrl(
  source: Extract<SyncSource, { type: 'm3u-url' }>,
  builder: CatalogBuilder,
  onProgress: (progress: SyncProgress) => void,
  deps: SyncDeps,
  proxyToken?: string,
): Promise<string | null> {
  const fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
  const proxyBase = deps.proxyBase ?? '/proxy';
  const headerTimeoutMs = deps.headerTimeoutMs ?? DEFAULT_HEADER_TIMEOUT_MS;
  const stallTimeoutMs = deps.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;

  onProgress({ phase: 'download', percent: 0, message: 'Conectando con la lista…' });
  const proxyUrl = buildProxyUrl(source.url, {
    base: proxyBase,
    mode: 'list',
    token: proxyToken || undefined,
  });

  const controller = new AbortController();
  let headerTimedOut = false;
  const headerTimer = setTimeout(() => {
    headerTimedOut = true;
    controller.abort();
  }, headerTimeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(proxyUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'text/plain, application/x-mpegurl, audio/x-mpegurl, */*' },
    });
  } catch {
    throw headerTimedOut ? new AppError('TIMEOUT') : new AppError('NETWORK');
  } finally {
    clearTimeout(headerTimer);
  }

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw httpStatusError(response.status);
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (/text\/html|application\/json|text\/xml|application\/xml/.test(contentType)) {
    void response.body?.cancel().catch(() => undefined);
    throw new AppError(
      'INVALID_FORMAT',
      'La URL devolvió HTML, JSON o XML en lugar de una lista M3U válida.',
    );
  }

  const contentLengthRaw = Number(response.headers.get('content-length'));
  const totalBytes =
    Number.isFinite(contentLengthRaw) && contentLengthRaw > 0 ? contentLengthRaw : undefined;

  const ingestor = new M3uIngestor(builder);
  let bytes = 0;
  let lastEmit = 0;

  const emitProgress = (force = false): void => {
    const timestamp = Date.now();
    if (!force && timestamp - lastEmit < 120) return;
    lastEmit = timestamp;
    const percent = totalBytes
      ? Math.max(0, Math.min(94, Math.round((bytes / totalBytes) * 94)))
      : null;
    const sizeMessage = totalBytes
      ? `${formatBytes(bytes)} de ${formatBytes(totalBytes)}`
      : formatBytes(bytes);
    onProgress({
      phase: 'parse',
      percent,
      message: `Descargando y analizando la lista… ${sizeMessage} · ${ingestor.entryCount.toLocaleString('es-ES')} entradas`,
      processed: ingestor.entryCount,
      bytes,
      totalBytes,
    });
  };

  emitProgress(true);

  const reader = response.body?.getReader();
  try {
    if (!reader) {
      const text = await response.text();
      bytes = new TextEncoder().encode(text).byteLength;
      await ingestor.feed(text);
      emitProgress(true);
    } else {
      const decoder = new TextDecoder('utf-8');
      for (;;) {
        const result = await readChunkWithTimeout(reader, stallTimeoutMs);
        if (result.done) break;
        const value = result.value;
        bytes += value.byteLength;
        const text = decoder.decode(value, { stream: true });
        if (text) await ingestor.feed(text);
        emitProgress();
      }
      const rest = decoder.decode();
      if (rest) await ingestor.feed(rest);
    }
    await ingestor.finish();
  } catch (error) {
    if (reader) void reader.cancel().catch(() => undefined);
    throw toAppError(error);
  }

  if (ingestor.entryCount === 0) throw emptyFormatError(ingestor.firstNonEmptyLine);
  onProgress({
    phase: 'parse',
    percent: 94,
    message: `Lista analizada: ${ingestor.entryCount.toLocaleString('es-ES')} entradas`,
    processed: ingestor.entryCount,
    bytes,
    totalBytes,
  });
  return ingestor.epgUrl;
}

// -----------------------------------------------------------------------------
// M3U por archivo
// -----------------------------------------------------------------------------

async function ingestM3uFile(
  source: Extract<SyncSource, { type: 'm3u-file' }>,
  builder: CatalogBuilder,
  onProgress: (progress: SyncProgress) => void,
): Promise<string | null> {
  onProgress({ phase: 'prepare', percent: 2, message: 'Leyendo archivo…' });
  const file = source.file;
  if (!file || file.size === 0) {
    throw new AppError('INVALID_FORMAT', 'El archivo está vacío.');
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new AppError('UNKNOWN', 'No se pudo leer el archivo seleccionado.');
  }

  onProgress({
    phase: 'parse',
    percent: 10,
    message: `Analizando «${file.name}»…`,
    processed: 0,
    bytes: 0,
    totalBytes: bytes.byteLength,
  });

  const text = decodePlaylistBytes(bytes);
  const ingestor = new M3uIngestor(builder);

  for (let offset = 0; offset < text.length; offset += FILE_CHUNK_SIZE) {
    await ingestor.feed(text.slice(offset, offset + FILE_CHUNK_SIZE));
    const progressPercent = Math.min(94, 10 + Math.round(((offset + FILE_CHUNK_SIZE) / text.length) * 84));
    onProgress({
      phase: 'parse',
      percent: progressPercent,
      message: `Analizando lista… ${ingestor.entryCount.toLocaleString('es-ES')} entradas`,
      processed: ingestor.entryCount,
      bytes: Math.min(bytes.byteLength, offset + FILE_CHUNK_SIZE),
      totalBytes: bytes.byteLength,
    });
  }

  await ingestor.finish();
  if (ingestor.entryCount === 0) throw emptyFormatError(ingestor.firstNonEmptyLine);
  return ingestor.epgUrl;
}

// -----------------------------------------------------------------------------
// Xtream Codes
// -----------------------------------------------------------------------------

async function ingestXtreamChunks<T>(
  rows: T[],
  mapChunk: (chunk: T[]) => BufferBatch,
  label: string,
  fromPercent: number,
  toPercent: number,
  onProgress: (progress: SyncProgress) => void,
): Promise<void> {
  if (rows.length === 0) return;
  let processed = 0;
  for (let i = 0; i < rows.length; i += XTREAM_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + XTREAM_CHUNK_SIZE);
    await writeBatch(mapChunk(chunk));
    processed += chunk.length;
    const percent = fromPercent + Math.round((processed / rows.length) * (toPercent - fromPercent));
    onProgress({
      phase: 'classify',
      percent,
      message: `${label}… ${processed.toLocaleString('es-ES')} de ${rows.length.toLocaleString('es-ES')}`,
      processed,
    });
  }
}

async function ingestXtream(
  source: Extract<SyncSource, { type: 'xtream' }>,
  builder: CatalogBuilder,
  onProgress: (progress: SyncProgress) => void,
  deps: SyncDeps,
  proxyToken?: string,
): Promise<void> {
  const fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
  const proxyBase = deps.proxyBase ?? '/proxy';
  const server = normalizeServerUrl(source.server);
  const client = new XtreamClient(
    { server, username: source.username, password: source.password },
    { fetchImpl, proxyBase, timeoutMs: XTREAM_REQUEST_TIMEOUT_MS, token: proxyToken || undefined },
  );

  onProgress({ phase: 'prepare', percent: 2, message: 'Conectando con el servidor Xtream…' });
  await client.getAccountInfo();

  onProgress({ phase: 'download', percent: 5, message: 'Cargando categorías…' });
  const liveCategories = await client.getLiveCategories();
  const vodCategories = await client.getVodCategories();
  const seriesCategories = await client.getSeriesCategories();
  builder.registerXtreamCategories('live', liveCategories);
  builder.registerXtreamCategories('movie', vodCategories);
  builder.registerXtreamCategories('series', seriesCategories);

  onProgress({ phase: 'download', percent: 10, message: 'Descargando canales en directo…' });
  const liveStreams = await client.getLiveStreams();
  await ingestXtreamChunks(
    liveStreams,
    (chunk) => builder.ingestXtreamLive(chunk),
    'Clasificando canales',
    10,
    40,
    onProgress,
  );

  onProgress({ phase: 'download', percent: 42, message: 'Descargando películas…' });
  const vodStreams = await client.getVodStreams();
  await ingestXtreamChunks(
    vodStreams,
    (chunk) => builder.ingestXtreamVod(chunk),
    'Clasificando películas',
    42,
    72,
    onProgress,
  );

  onProgress({ phase: 'download', percent: 74, message: 'Descargando series…' });
  const seriesRows: XtreamRaw[] = await client.getSeries();
  await ingestXtreamChunks(
    seriesRows,
    (chunk) => builder.ingestXtreamSeries(chunk),
    'Clasificando series',
    74,
    94,
    onProgress,
  );

  if (liveStreams.length === 0 && vodStreams.length === 0 && seriesRows.length === 0) {
    throw new AppError('EMPTY_LIST');
  }
}

// -----------------------------------------------------------------------------
// Orquestador del job
// -----------------------------------------------------------------------------

/**
 * Ejecuta una sincronización completa dentro del worker:
 * descarga/lee → parsea → clasifica por lotes → guarda con una generación nueva →
 * conmuta la lista activa → limpia generaciones antiguas.
 *
 * Si algo falla antes de la conmutación, la caché anterior queda intacta.
 */
export async function runSyncJob(
  job: SyncJob,
  onProgress: (progress: SyncProgress) => void,
  deps: SyncDeps = {},
): Promise<SyncResult> {
  const now = deps.now ?? (() => new Date());
  onProgress({ phase: 'prepare', percent: 0, message: 'Preparando actualización…' });

  const list = await db.lists.get(job.listId);
  if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');

  const overrides = await db.overrides.where('listId').equals(job.listId).toArray();
  const builder = new CatalogBuilder({
    listId: job.listId,
    generation: job.generation,
    overrides,
  });

  let committed = false;
  let counts: ListCounts | null = null;
  let discoveredEpgUrl: string | null = null;

  try {
    // Restos de un intento anterior con la misma generación (no toca la generación activa).
    await deleteGeneration(job.listId, job.generation);

    if (job.source.type === 'm3u-url') {
      discoveredEpgUrl = await ingestM3uUrl(job.source, builder, onProgress, deps, job.proxyToken);
    } else if (job.source.type === 'm3u-file') {
      discoveredEpgUrl = await ingestM3uFile(job.source, builder, onProgress);
    } else {
      await ingestXtream(job.source, builder, onProgress, deps, job.proxyToken);
    }

    onProgress({ phase: 'save', percent: 95, message: 'Guardando catálogo…' });
    const finalized = builder.finalize();
    const finishedAt = now().toISOString();

    await db.transaction('rw', [db.lists, db.groups, db.series], async () => {
      if (finalized.groups.length > 0) await db.groups.bulkPut(finalized.groups);
      if (finalized.series.length > 0) await db.series.bulkPut(finalized.series);
      const current = await db.lists.get(job.listId);
      if (!current) throw new AppError('UNKNOWN', 'La lista se eliminó durante la actualización.');
      await db.lists.update(job.listId, {
        activeGeneration: job.generation,
        counts: finalized.counts,
        lastUpdated: finishedAt,
        lastError: null,
      });
    });

    committed = true;
    counts = finalized.counts;
  } catch (error) {
    const appError = toAppError(error);
    if (!committed) {
      await deleteGeneration(job.listId, job.generation).catch(() => undefined);
      try {
        const current = await db.lists.get(job.listId);
        if (current) {
          await db.lists.update(job.listId, { lastError: errorToInfo(appError, now) });
        }
      } catch {
        // Si ni siquiera se puede guardar el error, prevalecen los datos anteriores.
      }
    }
    throw appError;
  }

  if (counts === null) throw new AppError('UNKNOWN');

  onProgress({ phase: 'cleanup', percent: 98, message: 'Limpiando datos anteriores…' });
  try {
    // Conserva solo la generación recién activada; borra la anterior y posibles huérfanas.
    await cleanupGenerationsExcept(job.listId, [job.generation]);
  } catch {
    // Un fallo de limpieza no invalida la lista ya activada; se reintentará al iniciar.
  }

  onProgress({ phase: 'done', percent: 100, message: 'Lista actualizada' });
  return { listId: job.listId, generation: job.generation, counts, discoveredEpgUrl };
}
