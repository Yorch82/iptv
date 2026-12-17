import { db } from '../data/db/database';
import { extractYearFromName, shortYear } from '../domain/format';
import type { CatalogItemRecord, SeriesRecord } from '../domain/models';
import { makeSearchEntry, searchEntries, type SearchEntry } from '../services/search/searchIndex';
import type {
  SearchFilter,
  SearchWorkerInMessage,
  SearchWorkerOutMessage,
} from '../services/search/searchTypes';

interface WorkerScope {
  onmessage: ((event: MessageEvent<SearchWorkerInMessage>) => void) | null;
  postMessage(message: SearchWorkerOutMessage): void;
}

const scope = self as unknown as WorkerScope;

let entries: SearchEntry[] = [];
let indexReady = false;
let initToken = 0;

function movieMeta(record: CatalogItemRecord): string {
  const year = extractYearFromName(record.name);
  return [year, record.rating].filter(Boolean).join(' · ') || record.groupName;
}

function seriesMeta(record: SeriesRecord): string {
  const year = shortYear(record.year);
  const parts: string[] = [];
  if (record.episodeCount > 0) {
    parts.push(`${record.episodeCount} ${record.episodeCount === 1 ? 'episodio' : 'episodios'}`);
  }
  if (year) parts.push(year);
  if (parts.length === 0) {
    const genre = record.genre
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)[0];
    if (genre) parts.push(genre);
  }
  return parts.join(' · ') || record.groupName;
}

async function buildIndex(listId: string, generation: string): Promise<void> {
  const token = ++initToken;
  indexReady = false;
  entries = [];
  scope.postMessage({ type: 'indexing' });
  const started = performance.now();

  const collected: SearchEntry[] = [];

  await db.items
    .where('[listId+generation+kind]')
    .equals([listId, generation, 'live'])
    .each((item: CatalogItemRecord) => {
      collected.push(
        makeSearchEntry({
          id: item.id,
          type: 'channel',
          name: item.name,
          logo: item.logo,
          groupName: item.groupName,
          meta: `Directo · ${item.groupName}`,
        }),
      );
    });

  await db.items
    .where('[listId+generation+kind]')
    .equals([listId, generation, 'movie'])
    .each((item: CatalogItemRecord) => {
      collected.push(
        makeSearchEntry({
          id: item.id,
          type: 'movie',
          name: item.name,
          logo: item.logo,
          groupName: item.groupName,
          meta: `Película · ${movieMeta(item)}`,
        }),
      );
    });

  await db.series
    .where('[listId+generation]')
    .equals([listId, generation])
    .each((series: SeriesRecord) => {
      collected.push(
        makeSearchEntry({
          id: series.id,
          type: 'series',
          name: series.name,
          logo: series.cover,
          groupName: series.groupName,
          meta: `Serie · ${seriesMeta(series)}`,
        }),
      );
    });

  if (token !== initToken) return;
  entries = collected;
  indexReady = true;
  scope.postMessage({
    type: 'ready',
    total: collected.length,
    tookMs: Math.round(performance.now() - started),
  });
}

function runSearch(
  requestId: number,
  query: string,
  filter: SearchFilter,
  limit: number,
): void {
  const started = performance.now();
  if (!indexReady) {
    scope.postMessage({
      type: 'results',
      requestId,
      query,
      items: [],
      counts: { all: 0, live: 0, movie: 0, series: 0 },
      total: 0,
      tookMs: 0,
    });
    return;
  }

  const outcome = searchEntries(entries, query, filter, limit);
  scope.postMessage({
    type: 'results',
    requestId,
    query,
    items: outcome.items,
    counts: outcome.counts,
    total: outcome.total,
    tookMs: Math.round((performance.now() - started) * 100) / 100,
  });
}

scope.onmessage = (event: MessageEvent<SearchWorkerInMessage>) => {
  const message = event.data;
  if (!message) return;
  if (message.type === 'init') {
    buildIndex(message.listId, message.generation).catch(() => {
      scope.postMessage({ type: 'error', message: 'No se pudo preparar el índice de búsqueda.' });
    });
    return;
  }
  if (message.type === 'search') {
    runSearch(message.requestId, message.query, message.filter, message.limit);
  }
};
