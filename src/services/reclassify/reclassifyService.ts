import { AppError } from '../../domain/errors';
import type { ContentKind, ListCounts } from '../../domain/models';
import { toKnownAppErrorCode } from '../sync/syncService';
import type {
  ReclassifyStartMessage,
  ReclassifyWorkerOutMessage,
} from './reclassifyMessages';

export interface ApplyOverrideResult {
  counts: ListCounts;
  moved: number;
  groupName: string;
}

/**
 * Aplica una corrección manual de grupo en un Web Worker para no bloquear la interfaz
 * aunque el grupo tenga miles de elementos.
 */
export function applyGroupOverride(
  listId: string,
  groupKey: string,
  targetKind: ContentKind,
): Promise<ApplyOverrideResult> {
  const worker = new Worker(new URL('../../workers/reclassify.worker.ts', import.meta.url), {
    type: 'module',
  });
  const jobId = crypto.randomUUID();

  return new Promise<ApplyOverrideResult>((resolve, reject) => {
    let settled = false;

    worker.onmessage = (event: MessageEvent<ReclassifyWorkerOutMessage>) => {
      const message = event.data;
      if (!message || message.jobId !== jobId || settled) return;
      settled = true;
      worker.terminate();
      if (message.type === 'done') resolve(message.result);
      else reject(new AppError(toKnownAppErrorCode(message.error.code), message.error.message));
    };

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(new AppError('UNKNOWN', 'No se pudo completar la corrección del grupo.'));
    };

    const start: ReclassifyStartMessage = { type: 'start', jobId, listId, groupKey, targetKind };
    worker.postMessage(start);
  });
}
