import { useEffect, useState } from 'react';
import { db } from '../data/db/database';
import type {
  CatalogItemRecord,
  EpisodeRecord,
  FavoriteRecord,
  HistoryRecord,
  ProgressRecord,
  SeriesRecord,
} from '../domain/models';
import { getFavoriteKeys } from '../services/library/libraryService';
import { useCatalogStore } from './catalogStore';
import { useLibraryStore } from './libraryStore';

/** Claves estables favoritas de la lista activa (para pintar corazones en tarjetas). */
export function useFavoriteKeys(listId: string | null): Set<string> {
  const version = useLibraryStore((state) => state.version);
  const [keys, setKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!listId) {
      setKeys(new Set());
      return;
    }
    let cancelled = false;
    getFavoriteKeys(listId)
      .then((result) => {
        if (!cancelled) setKeys(result);
      })
      .catch(() => {
        if (!cancelled) setKeys(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [listId, version]);

  return keys;
}

export interface FavoriteView {
  record: FavoriteRecord;
  type: 'channel' | 'movie' | 'series';
  item: CatalogItemRecord | null;
  series: SeriesRecord | null;
}

export interface ProgressView {
  record: ProgressRecord;
  item: CatalogItemRecord | null;
  episode: EpisodeRecord | null;
  series: SeriesRecord | null;
}

export interface HistoryView {
  record: HistoryRecord;
  type: 'channel' | 'movie' | 'episode';
  item: CatalogItemRecord | null;
  episode: EpisodeRecord | null;
  series: SeriesRecord | null;
}

export interface LibraryViewsState {
  loading: boolean;
  error: string | null;
  favorites: FavoriteView[];
  progress: ProgressView[];
  history: HistoryView[];
}

async function findItem(
  listId: string,
  generation: string,
  stableKey: string,
): Promise<CatalogItemRecord | undefined> {
  return db.items
    .where('stableKey')
    .equals(stableKey)
    .and((row) => row.listId === listId && row.generation === generation)
    .first();
}

async function findSeries(
  listId: string,
  generation: string,
  stableKey: string,
): Promise<SeriesRecord | undefined> {
  return db.series
    .where('stableKey')
    .equals(stableKey)
    .and((row) => row.listId === listId && row.generation === generation)
    .first();
}

async function findEpisode(
  listId: string,
  generation: string,
  stableKey: string,
): Promise<EpisodeRecord | undefined> {
  return db.episodes
    .where('stableKey')
    .equals(stableKey)
    .and((row) => row.listId === listId && row.generation === generation)
    .first();
}

/**
 * Carga favoritos, progreso e historial de la lista activa y los cruza con el catálogo
 * de la generación actual usando las claves estables (sobreviven a refrescos de lista).
 */
export function useLibraryViews(
  listId: string | null,
  generation: string | null,
): LibraryViewsState {
  const libraryVersion = useLibraryStore((state) => state.version);
  const catalogVersion = useCatalogStore((state) => state.version);
  const [state, setState] = useState<LibraryViewsState>({
    loading: true,
    error: null,
    favorites: [],
    progress: [],
    history: [],
  });

  useEffect(() => {
    if (!listId || !generation) {
      setState({ loading: false, error: null, favorites: [], progress: [], history: [] });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));

    const load = async (): Promise<void> => {
      try {
        const [favoriteRows, progressRows, historyRows] = await Promise.all([
          db.favorites.where('listId').equals(listId).toArray(),
          db.progress.where('listId').equals(listId).toArray(),
          db.history.where('listId').equals(listId).toArray(),
        ]);

        const favorites: FavoriteView[] = [];
        favoriteRows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        for (const record of favoriteRows) {
          if (record.entityType === 'series') {
            const series = await findSeries(listId, generation, record.stableKey);
            if (series) favorites.push({ record, type: 'series', item: null, series });
          } else {
            const item = await findItem(listId, generation, record.stableKey);
            if (item) {
              favorites.push({
                record,
                type: item.kind === 'live' ? 'channel' : 'movie',
                item,
                series: null,
              });
            }
          }
        }
        if (cancelled) return;

        const progress: ProgressView[] = [];
        progressRows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        for (const record of progressRows) {
          if (record.kind === 'movie') {
            const item = await findItem(listId, generation, record.stableKey);
            if (item) progress.push({ record, item, episode: null, series: null });
          } else {
            const episode = await findEpisode(listId, generation, record.stableKey);
            if (!episode) continue;
            const series = await db.series.get(episode.seriesId);
            if (series && series.listId === listId && series.generation === generation) {
              progress.push({ record, item: null, episode, series });
            }
          }
        }
        if (cancelled) return;

        const history: HistoryView[] = [];
        historyRows.sort((a, b) => b.lastWatchedAt.localeCompare(a.lastWatchedAt));
        for (const record of historyRows.slice(0, 60)) {
          if (record.entityType === 'episode') {
            const episode = await findEpisode(listId, generation, record.stableKey);
            if (!episode) continue;
            const series = await db.series.get(episode.seriesId);
            if (!series || series.listId !== listId || series.generation !== generation) continue;
            history.push({ record, type: 'episode', item: null, episode, series });
          } else {
            const item = await findItem(listId, generation, record.stableKey);
            if (!item) continue;
            history.push({
              record,
              type: item.kind === 'live' ? 'channel' : 'movie',
              item,
              episode: null,
              series: null,
            });
          }
        }
        if (cancelled) return;

        setState({ loading: false, error: null, favorites, progress, history });
      } catch {
        if (!cancelled) {
          setState({
            loading: false,
            error: 'No se pudo leer tu biblioteca local.',
            favorites: [],
            progress: [],
            history: [],
          });
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [listId, generation, libraryVersion, catalogVersion]);

  return state;
}
