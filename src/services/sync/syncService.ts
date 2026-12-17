import { AppError, type AppErrorCode } from '../../domain/errors';
import type {
  SyncJob,
  SyncProgress,
  SyncResult,
  SyncWorkerInMessage,
  SyncWorkerOutMessage,
} from './types';

export interface SyncHandlers {
  onProgress?: (progress: SyncProgress) => void;
}

export interface SyncHandle {
  jobId: string;
  promise: Promise<SyncResult>;
  cancel: () => void;
}

const KNOWN_CODES: AppErrorCode[] = [
  'NETWORK',
  'TIMEOUT',
  'HTTP',
  'INVALID_FORMAT',
  'EMPTY_LIST',
  'AUTH',
  'PROXY_UNAVAILABLE',
  'CANCELLED',
  'VAULT_LOCKED',
  'VAULT_WRONG_PASSWORD',
  'VAULT_CANCELLED',
  'VAULT_NOT_CONFIGURED',
  'VAULT_MALFORMED',
  'STORAGE',
  'UNKNOWN',
];

export function toKnownAppErrorCode(code: string): AppErrorCode {
  return (KNOWN_CODES as string[]).includes(code) ? (code as AppErrorCode) : 'UNKNOWN';
}

/**
 * Lanza una sincronización en un Web Worker dedicado (descarga + parseo + IndexedDB).
 * El worker se destruye al terminar, fallar o cancelar.
 */
export function startSyncJob(job: SyncJob, handlers: SyncHandlers = {}): SyncHandle {
  const worker = new Worker(new URL('../../workers/sync.worker.ts', import.meta.url), {
    type: 'module',
  });

  let settled = false;
  let rejectPromise: ((error: AppError) => void) | null = null;

  const promise = new Promise<SyncResult>((resolve, reject) => {
    rejectPromise = reject;

    worker.onmessage = (event: MessageEvent<SyncWorkerOutMessage>) => {
      const message = event.data;
      if (!message || message.jobId !== job.jobId) return;

      if (message.type === 'progress') {
        handlers.onProgress?.(message.progress);
        return;
      }

      if (settled) return;
      settled = true;

      if (message.type === 'done') {
        worker.terminate();
        resolve(message.result);
      } else {
        worker.terminate();
        reject(new AppError(toKnownAppErrorCode(message.error.code), message.error.message));
      }
    };

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(new AppError('UNKNOWN', 'El proceso de carga falló de forma inesperada.'));
    };

    worker.onmessageerror = () => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(new AppError('UNKNOWN', 'No se pudo interpretar la respuesta del proceso de carga.'));
    };

    const startMessage: SyncWorkerInMessage = { type: 'start', job };
    worker.postMessage(startMessage);
  });

  // Evita "unhandled rejection" si el llamador no llega a enganchar el catch antes de cancelar.
  promise.catch(() => undefined);

  const cancel = (): void => {
    if (settled) return;
    settled = true;
    worker.terminate();
    rejectPromise?.(new AppError('CANCELLED'));
  };

  return { jobId: job.jobId, promise, cancel };
}
