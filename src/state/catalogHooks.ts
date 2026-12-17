import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getGroupsByKind,
  getItemsPage,
  getSeriesPage,
} from '../data/db/catalogQueries';
import type { CatalogItemRecord, ContentKind, GroupRecord, SeriesRecord } from '../domain/models';
import { useCatalogStore } from './catalogStore';

export interface CatalogGroupsState {
  loading: boolean;
  groups: GroupRecord[];
  error: string | null;
}

/** Categorías de una sección para la lista/generación activas. */
export function useCatalogGroups(
  listId: string | null,
  generation: string | null,
  kind: ContentKind,
): CatalogGroupsState {
  const version = useCatalogStore((state) => state.version);
  const [state, setState] = useState<CatalogGroupsState>({
    loading: true,
    groups: [],
    error: null,
  });

  useEffect(() => {
    if (!listId || !generation) {
      setState({ loading: false, groups: [], error: null });
      return;
    }
    let cancelled = false;
    setState({ loading: true, groups: [], error: null });
    getGroupsByKind(listId, generation, kind)
      .then((groups) => {
        if (!cancelled) setState({ loading: false, groups, error: null });
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            loading: false,
            groups: [],
            error: 'No se pudieron leer las categorías del catálogo local.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [listId, generation, kind, version]);

  return state;
}

export interface PagedState<T> {
  records: T[];
  loading: boolean;
  loadingMore: boolean;
  /** Error en la primera página (no hay datos que mostrar). */
  error: string | null;
  /** Error al cargar una página adicional (los datos ya cargados siguen visibles). */
  loadMoreError: string | null;
  hasMore: boolean;
  loadMore: () => void;
}

function usePagedLoader<T>(
  fetcher: ((offset: number, limit: number) => Promise<T[]>) | null,
  pageSize: number,
): PagedState<T> {
  const [state, setState] = useState<Omit<PagedState<T>, 'loadMore'>>({
    records: [],
    loading: Boolean(fetcher),
    loadingMore: false,
    error: null,
    loadMoreError: null,
    hasMore: false,
  });

  const seqRef = useRef(0);
  const offsetRef = useRef(0);
  const busyRef = useRef(false);
  const hasMoreRef = useRef(false);

  useEffect(() => {
    const seq = ++seqRef.current;
    offsetRef.current = 0;
    busyRef.current = false;
    hasMoreRef.current = false;

    if (!fetcher) {
      setState({
        records: [],
        loading: false,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        hasMore: false,
      });
      return;
    }

    setState({
      records: [],
      loading: true,
      loadingMore: false,
      error: null,
      loadMoreError: null,
      hasMore: false,
    });

    fetcher(0, pageSize)
      .then((page) => {
        if (seqRef.current !== seq) return;
        offsetRef.current = page.length;
        hasMoreRef.current = page.length === pageSize;
        setState({
          records: page,
          loading: false,
          loadingMore: false,
          error: null,
          loadMoreError: null,
          hasMore: hasMoreRef.current,
        });
      })
      .catch(() => {
        if (seqRef.current !== seq) return;
        setState({
          records: [],
          loading: false,
          loadingMore: false,
          error: 'No se pudieron cargar los elementos de esta categoría.',
          loadMoreError: null,
          hasMore: false,
        });
      });
  }, [fetcher, pageSize]);

  const loadMore = useCallback(() => {
    if (!fetcher || busyRef.current || !hasMoreRef.current) return;
    const seq = seqRef.current;
    busyRef.current = true;
    setState((prev) => ({ ...prev, loadingMore: true, loadMoreError: null }));

    fetcher(offsetRef.current, pageSize)
      .then((page) => {
        if (seqRef.current !== seq) return;
        offsetRef.current += page.length;
        hasMoreRef.current = page.length === pageSize;
        busyRef.current = false;
        setState((prev) => ({
          ...prev,
          records: [...prev.records, ...page],
          loadingMore: false,
          loadMoreError: null,
          hasMore: hasMoreRef.current,
        }));
      })
      .catch(() => {
        if (seqRef.current !== seq) return;
        busyRef.current = false;
        setState((prev) => ({
          ...prev,
          loadingMore: false,
          loadMoreError: 'No se pudieron cargar más elementos.',
        }));
      });
  }, [fetcher, pageSize]);

  return { ...state, loadMore };
}

export interface UsePagedItemsParams {
  listId: string | null;
  generation: string | null;
  kind: 'live' | 'movie';
  groupId: string | null;
  pageSize?: number;
  enabled?: boolean;
}

/** Canales o películas paginados por `order` (índices v2). */
export function usePagedItems({
  listId,
  generation,
  kind,
  groupId,
  pageSize = 48,
  enabled = true,
}: UsePagedItemsParams): PagedState<CatalogItemRecord> {
  const version = useCatalogStore((state) => state.version);
  const active = enabled && Boolean(listId) && Boolean(generation);

  const fetcher = useCallback(
    (offset: number, limit: number) => {
      if (!listId || !generation) return Promise.resolve<CatalogItemRecord[]>([]);
      return getItemsPage({ listId, generation, kind, groupId, offset, limit });
    },
    // `version` fuerza una recarga cuando cambia el catálogo (override, refresco…).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listId, generation, kind, groupId, version],
  );

  return usePagedLoader(active ? fetcher : null, pageSize);
}

export interface UsePagedSeriesParams {
  listId: string | null;
  generation: string | null;
  groupId: string | null;
  pageSize?: number;
  enabled?: boolean;
}

/** Series paginadas por `order`. */
export function usePagedSeries({
  listId,
  generation,
  groupId,
  pageSize = 36,
  enabled = true,
}: UsePagedSeriesParams): PagedState<SeriesRecord> {
  const version = useCatalogStore((state) => state.version);
  const active = enabled && Boolean(listId) && Boolean(generation);

  const fetcher = useCallback(
    (offset: number, limit: number) => {
      if (!listId || !generation) return Promise.resolve<SeriesRecord[]>([]);
      return getSeriesPage({ listId, generation, groupId, offset, limit });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listId, generation, groupId, version],
  );

  return usePagedLoader(active ? fetcher : null, pageSize);
}
