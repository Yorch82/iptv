import { toAppError } from '../domain/errors';
import { reclassifyGroup } from '../services/reclassify/groupReclassifier';
import type {
  ReclassifyStartMessage,
  ReclassifyWorkerOutMessage,
} from '../services/reclassify/reclassifyMessages';

interface WorkerScope {
  onmessage: ((event: MessageEvent<ReclassifyStartMessage>) => void) | null;
  postMessage(message: ReclassifyWorkerOutMessage): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent<ReclassifyStartMessage>) => {
  const message = event.data;
  if (!message || message.type !== 'start') return;

  reclassifyGroup({
    listId: message.listId,
    groupKey: message.groupKey,
    targetKind: message.targetKind,
  })
    .then((result) => {
      scope.postMessage({ type: 'done', jobId: message.jobId, result });
    })
    .catch((error: unknown) => {
      const appError = toAppError(error);
      console.error('[butaca/reclassify] error', appError.code);
      scope.postMessage({
        type: 'error',
        jobId: message.jobId,
        error: { code: appError.code, message: appError.message },
      });
    });
};
