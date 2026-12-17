export type SearchFilter = 'all' | 'live' | 'movie' | 'series';

export type SearchResultType = 'channel' | 'movie' | 'series';

export interface SearchResultItem {
  id: string;
  type: SearchResultType;
  name: string;
  logo: string;
  groupName: string;
  meta: string;
}

export interface SearchCounts {
  all: number;
  live: number;
  movie: number;
  series: number;
}

export type SearchWorkerInMessage =
  | { type: 'init'; listId: string; generation: string }
  | { type: 'search'; requestId: number; query: string; filter: SearchFilter; limit: number };

export type SearchWorkerOutMessage =
  | { type: 'indexing' }
  | { type: 'ready'; total: number; tookMs: number }
  | { type: 'error'; message: string }
  | {
      type: 'results';
      requestId: number;
      query: string;
      items: SearchResultItem[];
      counts: SearchCounts;
      total: number;
      tookMs: number;
    };
