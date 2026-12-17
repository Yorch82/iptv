import type { CatalogItemRecord, EpisodeRecord, SeriesRecord } from './models';
import { normalizeText } from './text';

/**
 * Claves estables de contenido: no dependen de la generación de la lista, por lo que
 * favoritos, progreso e historial sobreviven a los refrescos del catálogo.
 */

/** Hash determinista de 64 bits (dos mezclas de 32 bits) en hexadecimal. */
export function hash64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function m3uItemStableKey(name: string, streamUrl: string): string {
  return `m:${hash64(`${normalizeText(name)}\n${streamUrl.trim()}`)}`;
}

export function xtreamItemStableKey(endpoint: 'live' | 'movie', streamId: string): string {
  return `x:${endpoint}:${streamId}`;
}

export function m3uSeriesStableKey(groupKey: string, normalizedSeriesKey: string): string {
  return `m:series:${hash64(`${groupKey}\n${normalizedSeriesKey}`)}`;
}

export function xtreamSeriesStableKey(seriesId: string): string {
  return `x:series:${seriesId}`;
}

export function m3uEpisodeStableKey(
  seriesStableKey: string,
  season: number,
  episode: number,
  title: string,
  streamUrl: string | null,
): string {
  return `${seriesStableKey}:e:${season}x${episode}:${hash64(`${normalizeText(title)}\n${streamUrl ?? ''}`)}`;
}

export function xtreamEpisodeStableKey(seriesStableKey: string, xtreamEpisodeId: string): string {
  return `${seriesStableKey}:e:${xtreamEpisodeId}`;
}

// -----------------------------------------------------------------------------
// Cálculo para registros existentes (migración v2 → v3)
// -----------------------------------------------------------------------------

export function legacyItemStableKey(
  item: Pick<CatalogItemRecord, 'name' | 'streamUrl' | 'xtreamStreamId' | 'xtreamKind' | 'kind'>,
): string {
  if (item.xtreamStreamId) {
    const endpoint = item.xtreamKind ?? (item.kind === 'live' ? 'live' : 'movie');
    return xtreamItemStableKey(endpoint, item.xtreamStreamId);
  }
  return m3uItemStableKey(item.name, item.streamUrl ?? '');
}

export function legacySeriesStableKey(
  series: Pick<SeriesRecord, 'name' | 'nameNorm' | 'groupKey' | 'xtreamSeriesId'>,
): string {
  if (series.xtreamSeriesId) return xtreamSeriesStableKey(series.xtreamSeriesId);
  return m3uSeriesStableKey(series.groupKey, series.nameNorm || normalizeText(series.name));
}

export function legacyEpisodeStableKey(
  episode: Pick<EpisodeRecord, 'xtreamEpisodeId' | 'season' | 'episode' | 'title' | 'streamUrl'>,
  seriesStableKey: string,
): string {
  if (episode.xtreamEpisodeId) {
    return xtreamEpisodeStableKey(seriesStableKey, episode.xtreamEpisodeId);
  }
  return m3uEpisodeStableKey(
    seriesStableKey,
    episode.season,
    episode.episode,
    episode.title,
    episode.streamUrl,
  );
}
