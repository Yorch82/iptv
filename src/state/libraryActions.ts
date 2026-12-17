import type {
  CatalogItemRecord,
  HistoryRecord,
  ListRecord,
  ProgressRecord,
  SeriesRecord,
} from '../domain/models';
import {
  clearHistory,
  deleteHistory,
  deleteProgress,
  recordHistory,
  saveProgress,
  toggleFavorite,
  type FavoriteInput,
  type HistoryInput,
} from '../services/library/libraryService';
import { useLibraryStore } from './libraryStore';

export function bumpLibrary(): void {
  useLibraryStore.getState().bump();
}

export function favoriteInputFromItem(item: CatalogItemRecord): FavoriteInput {
  return {
    stableKey: item.stableKey,
    entityType: item.kind === 'live' ? 'channel' : 'movie',
    name: item.name,
    poster: item.logo,
    groupName: item.groupName,
  };
}

export function favoriteInputFromSeries(series: SeriesRecord): FavoriteInput {
  return {
    stableKey: series.stableKey,
    entityType: 'series',
    name: series.name,
    poster: series.cover,
    groupName: series.groupName,
  };
}

export async function toggleFavoriteAction(
  list: Pick<ListRecord, 'id' | 'name'>,
  input: FavoriteInput,
): Promise<boolean> {
  const active = await toggleFavorite(list, input);
  bumpLibrary();
  return active;
}

export async function removeProgressAction(listId: string, stableKey: string): Promise<void> {
  await deleteProgress(listId, stableKey);
  bumpLibrary();
}

/** Guardado periódico durante la reproducción: no fuerza re-render de la biblioteca. */
export async function saveProgressSilent(record: ProgressRecord): Promise<void> {
  await saveProgress(record);
}

/** Guardado con aviso (pausa, cambio de contenido, cierre, fin). */
export async function saveProgressWithNotify(record: ProgressRecord): Promise<void> {
  await saveProgress(record);
  bumpLibrary();
}

export async function clearProgressWithNotify(listId: string, stableKey: string): Promise<void> {
  await deleteProgress(listId, stableKey);
  bumpLibrary();
}

export async function recordHistoryAction(input: HistoryInput | HistoryRecord): Promise<void> {
  await recordHistory(input as HistoryInput);
  bumpLibrary();
}

export async function removeHistoryAction(listId: string, stableKey: string): Promise<void> {
  await deleteHistory(listId, stableKey);
  bumpLibrary();
}

export async function clearHistoryAction(listId: string): Promise<void> {
  await clearHistory(listId);
  bumpLibrary();
}
