import { AppError } from '../../domain/errors';
import { toKnownAppErrorCode } from '../sync/syncService';
import type {
  EpgJob,
  EpgProgress,
  EpgResult,
  EpgWorkerInMessage,
  EpgWorkerOutMessage,
} from './types';

export interface EpgHandlers {
  onProgress?: (progress: EpgProgress) => void;
}

export interface EpgHandle {
  jobId: string;
  promise: Promise<EpgResult>;
  cancel: () => void;
}

/**
 * Lanza la descarga/parseo de una guía XMLTV en un Web Worker dedicado.
 * El worker se destruye al terminar, fallar o cancelar.
 */
export function startEpgJob(job: EpgJob, handlers: EpgHandlers = {}): EpgHandle {
  const worker = new Worker(new URL('../../workers/epg.worker.ts', import.meta.url), {
    type: 'module',
  });

  let settled = false;
  let rejectPromise: ((error: AppError) => void) | null = null;

  const promise = new Promise<EpgResult>((resolve, reject) => {
    rejectPromise = reject;

    worker.onmessage = (event: MessageEvent<EpgWorkerOutMessage>) => {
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
      reject(new AppError('UNKNOWN', 'El proceso de la guía falló de forma inesperada.'));
    };

    const startMessage: EpgWorkerInMessage = { type: 'start', job };
    worker.postMessage(startMessage);
  });

  promise.catch(() => undefined);

  const cancel = (): void => {
    if (settled) return;
    settled = true;
    worker.terminate();
    rejectPromise?.(new AppError('CANCELLED'));
  };

  return { jobId: job.jobId, promise, cancel };
}
