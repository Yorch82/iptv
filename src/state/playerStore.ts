import { create } from 'zustand';
import type { CatalogItemRecord, EpisodeRecord, ListRecord, SeriesRecord } from '../domain/models';

export type PlayerLaunch =
  | {
      kind: 'live';
      list: ListRecord;
      groupId: string | null;
      groupName: string;
      item: CatalogItemRecord;
    }
  | { kind: 'movie'; list: ListRecord; item: CatalogItemRecord }
  | {
      kind: 'episodes';
      list: ListRecord;
      series: SeriesRecord;
      episodes: EpisodeRecord[];
      episode: EpisodeRecord;
    };

interface PlayerStoreState {
  launch: PlayerLaunch | null;
  sessionId: number;
  openLive: (input: {
    list: ListRecord;
    groupId: string | null;
    groupName: string;
    item: CatalogItemRecord;
  }) => void;
  openMovie: (input: { list: ListRecord; item: CatalogItemRecord }) => void;
  openEpisodes: (input: {
    list: ListRecord;
    series: SeriesRecord;
    episodes: EpisodeRecord[];
    episode: EpisodeRecord;
  }) => void;
  close: () => void;
}

export const usePlayerStore = create<PlayerStoreState>((set) => ({
  launch: null,
  sessionId: 0,

  openLive: (input) =>
    set((state) => ({
      launch: { kind: 'live', ...input },
      sessionId: state.sessionId + 1,
    })),

  openMovie: (input) =>
    set((state) => ({
      launch: { kind: 'movie', ...input },
      sessionId: state.sessionId + 1,
    })),

  openEpisodes: (input) =>
    set((state) => ({
      launch: { kind: 'episodes', ...input },
      sessionId: state.sessionId + 1,
    })),

  close: () => set({ launch: null }),
}));
