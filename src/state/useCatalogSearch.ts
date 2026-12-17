import { useEffect, useRef, useState } from 'react';
import type {
  SearchCounts,
  SearchFilter,
  SearchResultItem,
  SearchWorkerInMessage,
  SearchWorkerOutMessage,
} from '../services/search/searchTypes';
import { useCatalogStore } from './catalogStore';

const EMPTY_COUNTS: SearchCounts = { all: 0, live: 0, movie: 0, series: 0 };
const DEBOUNCE_MS = 70;

export interface CatalogSearchState {
  indexing: boolean;
  ready: boolean;
  indexedCount: number;
  indexTookMs: number | null;
  indexError: string | null;
  searching: boolean;
  items: SearchResultItem[];
  counts: SearchCounts;
  total: number;
  searchTookMs: number | null;
}

export interface UseCatalogSearchResult extends CatalogSearchState {
  retry: () => void;
}

/**
 * Índice de búsqueda global en un Web Worker: carga nombres de canales, películas y series
 * de la lista/generación activas y responde consultas con filtrado instantáneo.
 */
export function useCatalogSearch(
  listId: string | null,
  generation: string | null,
  query: string,
  filter: SearchFilter,
  limit: number,
): UseCatalogSearchResult {
  const catalogVersion = useCatalogStore((state) => state.version);
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState<CatalogSearchState>({
    indexing: Boolean(listId && generation),
    ready: false,
    indexedCount: 0,
    indexTookMs: null,
    indexError: null,
    searching: false,
    items: [],
    counts: EMPTY_COUNTS,
    total: 0,
    searchTookMs: null,
  });

  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const readyRef = useRef(false);

  useEffect(() => {
    if (!listId || !generation) {
      readyRef.current = false;
      setState({
        indexing: false,
        ready: false,
        indexedCount: 0,
        indexTookMs: null,
        indexError: null,
        searching: false,
        items: [],
        counts: EMPTY_COUNTS,
        total: 0,
        searchTookMs: null,
      });
      return;
    }

    readyRef.current = false;
    setState((prev) => ({
      ...prev,
      indexing: true,
      ready: false,
      indexedCount: 0,
      indexTookMs: null,
      indexError: null,
      searching: false,
      items: [],
      counts: EMPTY_COUNTS,
      total: 0,
      searchTookMs: null,
    }));

    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/search.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      setState((prev) => ({
        ...prev,
        indexing: false,
        ready: false,
        indexError: 'No se pudo iniciar el buscador en este navegador.',
      }));
      return;
    }
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<SearchWorkerOutMessage>) => {
      const message = event.data;
      if (!message) return;
      if (message.type === 'indexing') {
        setState((prev) => ({ ...prev, indexing: true }));
        return;
      }
      if (message.type === 'ready') {
        readyRef.current = true;
        setState((prev) => ({
          ...prev,
          indexing: false,
          ready: true,
          indexedCount: message.total,
          indexTookMs: message.tookMs,
          indexError: null,
        }));
        return;
      }
      if (message.type === 'error') {
        readyRef.current = false;
        setState((prev) => ({
          ...prev,
          indexing: false,
          ready: false,
          indexError: message.message,
        }));
        return;
      }
      if (message.type === 'results' && message.requestId === requestIdRef.current) {
        setState((prev) => ({
          ...prev,
          searching: false,
          items: message.items,
          counts: message.counts,
          total: message.total,
          searchTookMs: message.tookMs,
        }));
      }
    };

    worker.onerror = () => {
      readyRef.current = false;
      setState((prev) => ({
        ...prev,
        indexing: false,
        ready: false,
        searching: false,
        indexError: 'El índice de búsqueda se detuvo de forma inesperada.',
      }));
    };

    const initMessage: SearchWorkerInMessage = { type: 'init', listId, generation };
    worker.postMessage(initMessage);

    return () => {
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
      readyRef.current = false;
    };
  }, [listId, generation, catalogVersion, retryKey]);

  // Consulta con pequeño debounce; el worker responde en pocos milisegundos.
  useEffect(() => {
    const worker = workerRef.current;
    const normalized = query.trim();
    if (!worker || !state.ready || !normalized) {
      requestIdRef.current += 1;
      setState((prev) =>
        prev.items.length === 0 &&
        prev.total === 0 &&
        !prev.searching &&
        prev.counts.all === 0
          ? prev
          : { ...prev, searching: false, items: [], counts: EMPTY_COUNTS, total: 0, searchTookMs: null },
      );
      return;
    }

    const requestId = ++requestIdRef.current;
    setState((prev) => ({ ...prev, searching: true }));
    const timer = window.setTimeout(() => {
      const message: SearchWorkerInMessage = {
        type: 'search',
        requestId,
        query: normalized,
        filter,
        limit,
      };
      worker.postMessage(message);
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [query, filter, limit, state.ready]);

  return {
    ...state,
    retry: () => setRetryKey((key) => key + 1),
  };
}
