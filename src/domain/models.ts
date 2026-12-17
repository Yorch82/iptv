export type SourceType = 'm3u-url' | 'm3u-file' | 'xtream';

export type ContentKind = 'live' | 'movie' | 'series';

export interface ListCounts {
  live: number;
  movies: number;
  series: number;
  episodes: number;
  total: number;
  groups: number;
}

export const EMPTY_COUNTS: ListCounts = {
  live: 0,
  movies: 0,
  series: 0,
  episodes: 0,
  total: 0,
  groups: 0,
};

export interface SourceMeta {
  /** Host sin credenciales, solo para mostrar en la interfaz. */
  displayHost?: string;
  fileName?: string;
  fileSize?: number;
}

export interface ListErrorInfo {
  code: string;
  message: string;
  at: string;
}

export interface ListRecord {
  id: string;
  name: string;
  sourceType: SourceType;
  sourceMeta: SourceMeta;
  /** Referencia a la caja fuerte. El secreto (URL o credenciales) nunca se guarda aquí. */
  secretRef: string | null;
  activeGeneration: string | null;
  counts: ListCounts;
  createdAt: string;
  updatedAt: string;
  lastUpdated: string | null;
  lastError: ListErrorInfo | null;
}

export interface GroupRecord {
  id: string;
  listId: string;
  generation: string;
  kind: ContentKind;
  key: string;
  name: string;
  count: number;
  order: number;
}

/** Canales en directo y películas (contenido reproducible de forma directa). */
export interface CatalogItemRecord {
  id: string;
  listId: string;
  generation: string;
  /** Clave estable entre generaciones (favoritos, progreso, historial). */
  stableKey: string;
  kind: 'live' | 'movie';
  groupId: string;
  groupKey: string;
  groupName: string;
  name: string;
  nameNorm: string;
  logo: string;
  tvgId: string;
  tvgName: string;
  streamUrl: string | null;
  xtreamStreamId: string | null;
  /** Endpoint original de Xtream (live/movie). Permite reclasificar sin romper la URL de reproducción. */
  xtreamKind: 'live' | 'movie' | null;
  containerExt: string | null;
  rating: string | null;
  /** Cabeceras opcionales de la lista M3U (#EXTVLCOPT o pipe de Kodi); se envían a través del proxy. */
  httpUserAgent: string;
  httpReferrer: string;
  order: number;
}

export interface SeriesRecord {
  id: string;
  listId: string;
  generation: string;
  stableKey: string;
  groupId: string;
  groupKey: string;
  groupName: string;
  name: string;
  nameNorm: string;
  cover: string;
  plot: string;
  cast: string;
  director: string;
  genre: string;
  year: string;
  rating: string;
  xtreamSeriesId: string | null;
  episodeCount: number;
  order: number;
}

export interface EpisodeRecord {
  id: string;
  listId: string;
  generation: string;
  /** Clave estable entre generaciones (progreso, historial, favoritos de episodios). */
  stableKey: string;
  seriesId: string;
  season: number;
  episode: number;
  title: string;
  streamUrl: string | null;
  xtreamEpisodeId: string | null;
  containerExt: string | null;
  duration: string | null;
  plot: string;
  httpUserAgent: string;
  httpReferrer: string;
  order: number;
}

export interface GroupOverrideRecord {
  id: string;
  listId: string;
  groupKey: string;
  groupName: string;
  kind: ContentKind;
  createdAt: string;
}

export interface SecretUrls {
  /** Secreto de una lista M3U por URL: la URL completa (puede contener tokens). */
  url: string;
}

export interface SecretXtream {
  server: string;
  username: string;
  password: string;
}

export interface VaultKdfParams {
  algorithm: 'argon2id';
  iterations: number;
  memorySize: number;
  parallelism: number;
  hashLength: number;
}

export interface VaultRecord {
  id: 'vault';
  version: 1;
  kdf: VaultKdfParams;
  /** Sal en base64. */
  salt: string;
  /** IV (12 bytes) + texto cifrado AES-256-GCM, en base64. */
  payload: string;
  createdAt: string;
  updatedAt: string;
}

// -----------------------------------------------------------------------------
// Biblioteca personal (Fase 4): favoritos, continuar viendo e historial
// -----------------------------------------------------------------------------

export type LibraryEntityType = 'channel' | 'movie' | 'series' | 'episode';

export interface FavoriteRecord {
  /** `${listId}|${stableKey}` */
  id: string;
  listId: string;
  listName: string;
  stableKey: string;
  entityType: 'channel' | 'movie' | 'series';
  name: string;
  poster: string;
  groupName: string;
  createdAt: string;
}

export interface ProgressRecord {
  /** `${listId}|${stableKey}` del elemento en reproducción (película o episodio). */
  id: string;
  listId: string;
  listName: string;
  kind: 'movie' | 'episode';
  stableKey: string;
  /** Clave estable de la serie cuando kind === 'episode'. */
  seriesStableKey: string | null;
  title: string;
  subtitle: string;
  poster: string;
  groupName: string;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
}

export interface HistoryRecord {
  /** `${listId}|${stableKey}` */
  id: string;
  listId: string;
  listName: string;
  stableKey: string;
  entityType: 'channel' | 'movie' | 'episode';
  seriesStableKey: string | null;
  title: string;
  subtitle: string;
  poster: string;
  groupName: string;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  lastWatchedAt: string;
  playCount: number;
}
