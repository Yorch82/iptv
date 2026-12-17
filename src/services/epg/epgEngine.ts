import { db } from '../../data/db/database';
import { XmltvStreamParser, type XmltvProgramme } from '../../data/parsers/xmltv';
import { AppError, errorToInfo, toAppError } from '../../domain/errors';
import type { EpgProgramRecord } from '../../domain/models';
import { formatBytes } from '../../domain/text';
import { buildProxyUrl } from '../proxyUrl';
import type { EpgJob, EpgProgress, EpgResult } from './types';

export interface EpgDeps {
  fetchImpl?: typeof fetch;
  proxyBase?: string;
  now?: () => Date;
  headerTimeoutMs?: number;
  stallTimeoutMs?: number;
  windowBeforeMs?: number;
  windowAfterMs?: number;
  batchSize?: number;
}

const DEFAULT_HEADER_TIMEOUT_MS = 30_000;
const DEFAULT_STALL_TIMEOUT_MS = 30_000;
const DEFAULT_WINDOW_BEFORE_MS = 2 * 60 * 60 * 1000;
const DEFAULT_WINDOW_AFTER_MS = 48 * 60 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 800;

function httpStatusError(status: number): AppError {
  if (status === 408 || status === 504) return new AppError('TIMEOUT');
  if (status === 502 || status === 503) return new AppError('NETWORK');
  if (status === 404 || status === 403 || status === 401) {
    return new AppError('INVALID_FORMAT', `La guía XMLTV no está disponible en esa URL (HTTP ${status}).`);
  }
  return new AppError('HTTP', `El servidor de la guía respondió con un error (HTTP ${status}).`, status);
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

function looksLikeHtmlOrJson(sample: string): boolean {
  const trimmed = sample.trimStart().slice(0, 200).toLowerCase();
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[')
  );
}

/**
 * Descarga una guía XMLTV a través del proxy, la parsea en streaming y guarda los programas
 * dentro de la ventana horaria configurada. Mantiene la guía anterior si la nueva falla.
 */
export async function runEpgJob(
  job: EpgJob,
  onProgress: (progress: EpgProgress) => void,
  deps: EpgDeps = {},
): Promise<EpgResult> {
  const now = (deps.now ?? (() => new Date()))();
  const windowStart = job.windowStart ?? now.getTime() - (deps.windowBeforeMs ?? DEFAULT_WINDOW_BEFORE_MS);
  const windowEnd = job.windowEnd ?? now.getTime() + (deps.windowAfterMs ?? DEFAULT_WINDOW_AFTER_MS);
  const batchSize = Math.max(1, deps.batchSize ?? DEFAULT_BATCH_SIZE);
  const fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
  const proxyBase = deps.proxyBase ?? '/proxy';
  const runId = job.runId;

  const list = await db.lists.get(job.listId);
  if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');
  const previousMeta = list.epg;
  const previousOk = previousMeta?.status === 'ok';

  let count = 0;
  try {
    onProgress({ phase: 'prepare', percent: 2, message: 'Conectando con la guía XMLTV…' });
    // Restos de un intento anterior con el mismo runId.
    await db.epgPrograms.where('runId').equals(runId).delete();

    const proxyUrl = buildProxyUrl(job.url, {
      base: proxyBase,
      mode: 'list',
      token: job.proxyToken || undefined,
    });

    const controller = new AbortController();
    let headerTimedOut = false;
    const headerTimer = setTimeout(() => {
      headerTimedOut = true;
      controller.abort();
    }, deps.headerTimeoutMs ?? DEFAULT_HEADER_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetchImpl(proxyUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/xml, text/xml, application/gzip, */*' },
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
    if (/text\/html|application\/json/.test(contentType)) {
      void response.body?.cancel().catch(() => undefined);
      throw new AppError('INVALID_FORMAT', 'La URL de la guía no devolvió un archivo XMLTV válido.');
    }

    const contentLengthRaw = Number(response.headers.get('content-length'));
    const totalBytes =
      Number.isFinite(contentLengthRaw) && contentLengthRaw > 0 ? contentLengthRaw : undefined;

    const parser = new XmltvStreamParser({ windowStart, windowEnd });
    const channels = new Set<string>();
    let bytes = 0;
    let pending: EpgProgramRecord[] = [];
    let lastEmit = 0;

    const emit = (force = false): void => {
      const timestamp = Date.now();
      if (!force && timestamp - lastEmit < 150) return;
      lastEmit = timestamp;
      const percent = totalBytes
        ? Math.max(4, Math.min(90, 4 + Math.round((bytes / totalBytes) * 86)))
        : null;
      const sizeText = totalBytes
        ? `${formatBytes(bytes)} de ${formatBytes(totalBytes)}`
        : formatBytes(bytes);
      onProgress({
        phase: 'download',
        percent,
        message: `Descargando guía XMLTV… ${sizeText} · ${count.toLocaleString('es-ES')} programas`,
        bytes,
        totalBytes,
        programs: count,
      });
    };

    const flush = async (): Promise<void> => {
      if (pending.length === 0) return;
      const batch = pending;
      pending = [];
      await db.epgPrograms.bulkPut(batch);
    };

    const handlePrograms = async (programs: XmltvProgramme[]): Promise<void> => {
      if (programs.length === 0) return;
      for (const program of programs) {
        channels.add(program.channelId);
        count += 1;
        pending.push({
          id: `${job.listId}|${program.start}|${program.channelId}`,
          listId: job.listId,
          runId,
          channelId: program.channelId,
          start: program.start,
          end: program.end,
          title: program.title,
          desc: program.description,
          category: program.category,
        });
        if (pending.length >= batchSize) await flush();
      }
    };

    const reader = response.body?.getReader();
    try {
      if (!reader) {
        const text = await response.text();
        bytes = new TextEncoder().encode(text).byteLength;
        if (looksLikeHtmlOrJson(text.slice(0, 200))) {
          throw new AppError('INVALID_FORMAT', 'La URL de la guía no devolvió un archivo XMLTV válido.');
        }
        await handlePrograms(parser.push(text));
        await handlePrograms(parser.finish());
        emit(true);
      } else {
        const decoder = new TextDecoder('utf-8');
        let firstChunk = true;
        emit(true);
        for (;;) {
          const result = await readChunkWithTimeout(
            reader,
            deps.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS,
          );
          if (result.done) break;
          const value = result.value;
          bytes += value.byteLength;
          const text = decoder.decode(value, { stream: true });
          if (firstChunk && text) {
            firstChunk = false;
            if (looksLikeHtmlOrJson(text.slice(0, 200))) {
              throw new AppError('INVALID_FORMAT', 'La URL de la guía no devolvió un archivo XMLTV válido.');
            }
          }
          if (text) await handlePrograms(parser.push(text));
          emit();
        }
        const rest = decoder.decode();
        if (rest) await handlePrograms(parser.push(rest));
        await handlePrograms(parser.finish());
        emit(true);
      }
    } catch (error) {
      if (reader) void reader.cancel().catch(() => undefined);
      throw error;
    }

    await flush();
    if (count === 0) {
      throw new AppError(
        'INVALID_FORMAT',
        'La guía XMLTV no contiene programas para las próximas horas o no tiene el formato esperado.',
      );
    }

    onProgress({ phase: 'save', percent: 94, message: 'Guardando la guía…', programs: count });

    // Conserva solo los programas de la nueva ejecución (borra guías anteriores de esta lista).
    const staleKeys = await db.epgPrograms
      .where('listId')
      .equals(job.listId)
      .filter((program) => program.runId !== runId)
      .primaryKeys();
    if (staleKeys.length > 0) await db.epgPrograms.bulkDelete(staleKeys);

    const finishedAt = (deps.now ?? (() => new Date()))().toISOString();
    await db.lists.update(job.listId, {
      epg: {
        status: 'ok',
        updatedAt: finishedAt,
        lastError: null,
        channelCount: channels.size,
        programCount: count,
        sourceHost: job.sourceHost,
      },
    });

    onProgress({ phase: 'done', percent: 100, message: 'Guía actualizada', programs: count });
    return { listId: job.listId, channelCount: channels.size, programCount: count, bytes };
  } catch (error) {
    const appError = toAppError(error);
    try {
      await db.epgPrograms.where('runId').equals(runId).delete();
    } catch {
      // La limpieza de un intento fallido no debe ocultar el error original.
    }
    try {
      const current = await db.lists.get(job.listId);
      if (current) {
        await db.lists.update(job.listId, {
          epg: {
            status: previousOk ? 'ok' : 'error',
            updatedAt: previousOk ? (previousMeta?.updatedAt ?? null) : null,
            channelCount: previousOk ? (previousMeta?.channelCount ?? 0) : 0,
            programCount: previousOk ? (previousMeta?.programCount ?? 0) : 0,
            sourceHost: job.sourceHost ?? previousMeta?.sourceHost ?? null,
            lastError: errorToInfo(appError, deps.now ?? (() => new Date())),
          },
        });
      }
    } catch {
      // Si no se puede guardar el error, la guía anterior sigue disponible.
    }
    throw appError;
  }
}
