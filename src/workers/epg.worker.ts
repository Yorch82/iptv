import { toAppError } from '../domain/errors';
import { runEpgJob } from '../services/epg/epgEngine';
import type {
  EpgProgress,
  EpgWorkerInMessage,
  EpgWorkerOutMessage,
} from '../services/epg/types';

interface WorkerScope {
  onmessage: ((event: MessageEvent<EpgWorkerInMessage>) => void) | null;
  postMessage(message: EpgWorkerOutMessage): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent<EpgWorkerInMessage>) => {
  const message = event.data;
  if (!message || message.type !== 'start') return;
  const { job } = message;

  const emit = (progress: EpgProgress): void => {
    scope.postMessage({ type: 'progress', jobId: job.jobId, progress });
  };

  runEpgJob(job, emit)
    .then((result) => {
      scope.postMessage({ type: 'done', jobId: job.jobId, result });
    })
    .catch((error: unknown) => {
      const appError = toAppError(error);
      // Solo el código; nunca se registran URLs ni credenciales.
      console.error('[butaca/epg] error', appError.code);
      scope.postMessage({
        type: 'error',
        jobId: job.jobId,
        error: { code: appError.code, message: appError.message },
      });
    });
};
