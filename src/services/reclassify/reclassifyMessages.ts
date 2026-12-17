import type { ContentKind, ListCounts } from '../../domain/models';

export interface ReclassifyStartMessage {
  type: 'start';
  jobId: string;
  listId: string;
  groupKey: string;
  targetKind: ContentKind;
}

export interface ReclassifyDoneMessage {
  type: 'done';
  jobId: string;
  result: { counts: ListCounts; moved: number; groupName: string };
}

export interface ReclassifyErrorMessage {
  type: 'error';
  jobId: string;
  error: { code: string; message: string };
}

export type ReclassifyWorkerOutMessage = ReclassifyDoneMessage | ReclassifyErrorMessage;
