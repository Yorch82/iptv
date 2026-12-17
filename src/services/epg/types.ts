export type EpgPhase = 'prepare' | 'download' | 'parse' | 'save' | 'done';

export interface EpgProgress {
  phase: EpgPhase;
  /** 0-100 o null si no se conoce el tamaño total. */
  percent: number | null;
  message: string;
  bytes?: number;
  totalBytes?: number;
  programs?: number;
}

export interface EpgJob {
  jobId: string;
  runId: string;
  listId: string;
  url: string;
  sourceHost: string | null;
  /** Token opcional del proxy local (nunca se guarda en IndexedDB). */
  proxyToken?: string;
  /** Ventana horaria a conservar (ms UTC). Por defecto: ahora − 2 h hasta ahora + 48 h. */
  windowStart?: number;
  windowEnd?: number;
}

export interface EpgResult {
  listId: string;
  channelCount: number;
  programCount: number;
  bytes: number;
}

export type EpgWorkerInMessage = { type: 'start'; job: EpgJob };

export type EpgWorkerOutMessage =
  | { type: 'progress'; jobId: string; progress: EpgProgress }
  | { type: 'done'; jobId: string; result: EpgResult }
  | { type: 'error'; jobId: string; error: { code: string; message: string } };
