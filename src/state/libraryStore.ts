import { create } from 'zustand';

interface LibraryUiState {
  /** Se incrementa cuando cambian favoritos, progreso o historial. */
  version: number;
  bump: () => void;
}

export const useLibraryStore = create<LibraryUiState>((set) => ({
  version: 0,
  bump: () => set((state) => ({ version: state.version + 1 })),
}));
