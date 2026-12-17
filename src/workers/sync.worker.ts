import { toAppError } from '../domain/errors';
import { runSyncJob } from '../services/sync/syncEngine';
import type {
  SyncProgress,
  SyncWorkerInMessage,
  SyncWorkerOutMessage,
} from '../services/sync/types';

interface WorkerScope {
  onmessage: ((event: MessageEvent<SyncWorkerInMessage>) => void) | null;
  postMessage(message: SyncWorkerOutMessage): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent<SyncWorkerInMessage>) => {
  const message = event.data;
  if (!message || message.type !== 'start') return;
  const { job } = message;

  const emit = (progress: SyncProgress): void => {
    scope.postMessage({ type: 'progress', jobId: job.jobId, progress });
  };

  runSyncJob(job, emit)
    .then((result) => {
      scope.postMessage({ type: 'done', jobId: job.jobId, result });
    })
    .catch((error: unknown) => {
      const appError = toAppError(error);
      // Solo el código; nunca se registran URLs, credenciales ni cuerpos de respuesta.
      console.error('[butaca/sync] error', appError.code);
      scope.postMessage({
        type: 'error',
        jobId: job.jobId,
        error: { code: appError.code, message: appError.message },
      });
    });
};
