import { create } from 'zustand';
import type { ContentKind } from '../domain/models';

export type CatalogViewMode = 'grid' | 'list';

export interface OverrideTarget {
  listId: string;
  groupKey: string;
  groupName: string;
  kind: ContentKind;
  count: number;
}

const VIEW_MODES_KEY = 'butaca:viewModes';
const DEFAULT_VIEW_MODES: Record<ContentKind, CatalogViewMode> = {
  live: 'list',
  movie: 'grid',
  series: 'grid',
};

function loadViewModes(): Record<ContentKind, CatalogViewMode> {
  const fallback = { ...DEFAULT_VIEW_MODES };
  try {
    const raw = window.localStorage.getItem(VIEW_MODES_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Record<ContentKind, unknown>>;
    const isMode = (value: unknown): value is CatalogViewMode => value === 'grid' || value === 'list';
    return {
      live: isMode(parsed.live) ? parsed.live : fallback.live,
      movie: isMode(parsed.movie) ? parsed.movie : fallback.movie,
      series: isMode(parsed.series) ? parsed.series : fallback.series,
    };
  } catch {
    return fallback;
  }
}

interface CatalogUiState {
  /** Se incrementa cuando cambia el catálogo (override, episodios cargados, sincronización…). */
  version: number;
  viewModes: Record<ContentKind, CatalogViewMode>;
  overrideTarget: OverrideTarget | null;
  bumpVersion: () => void;
  setViewMode: (kind: ContentKind, mode: CatalogViewMode) => void;
  openOverride: (target: OverrideTarget) => void;
  closeOverride: () => void;
}

export const useCatalogStore = create<CatalogUiState>((set, get) => ({
  version: 0,
  viewModes: loadViewModes(),
  overrideTarget: null,

  bumpVersion: () => set((state) => ({ version: state.version + 1 })),

  setViewMode: (kind, mode) => {
    const viewModes = { ...get().viewModes, [kind]: mode };
    try {
      window.localStorage.setItem(VIEW_MODES_KEY, JSON.stringify(viewModes));
    } catch {
      // Sin persistencia: el modo de vista se mantiene en memoria.
    }
    set({ viewModes });
  },

  openOverride: (target) => set({ overrideTarget: target }),
  closeOverride: () => set({ overrideTarget: null }),
}));
