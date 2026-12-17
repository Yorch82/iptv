import type { ListCounts } from '../../domain/models';

export type SyncPhase = 'prepare' | 'download' | 'parse' | 'classify' | 'save' | 'cleanup' | 'done';

export interface SyncProgress {
  phase: SyncPhase;
  /** 0-100, o null si no se puede determinar (descarga sin Content-Length). */
  percent: number | null;
  message: string;
  /** Entradas procesadas hasta el momento. */
  processed?: number;
  bytes?: number;
  totalBytes?: number;
}

export type SyncSource =
  | { type: 'm3u-url'; url: string }
  | { type: 'm3u-file'; file: File }
  | { type: 'xtream'; server: string; username: string; password: string };

export interface SyncJob {
  jobId: string;
  listId: string;
  generation: string;
  source: SyncSource;
  /** Token opcional del proxy local (PROXY_TOKEN). Nunca se guarda en IndexedDB. */
  proxyToken?: string;
}

export interface SyncResult {
  listId: string;
  generation: string;
  counts: ListCounts;
  /** URL de guía XMLTV encontrada en la cabecera `#EXTM3U` (solo listas M3U). */
  discoveredEpgUrl: string | null;
}

export type SyncWorkerInMessage = { type: 'start'; job: SyncJob };

export type SyncWorkerOutMessage =
  | { type: 'progress'; jobId: string; progress: SyncProgress }
  | { type: 'done'; jobId: string; result: SyncResult }
  | { type: 'error'; jobId: string; error: { code: string; message: string } };
