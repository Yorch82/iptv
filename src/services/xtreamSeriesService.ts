import { db } from '../data/db/database';
import { xtreamString, XtreamClient } from '../data/sources/xtreamClient';
import { AppError } from '../domain/errors';
import type { EpisodeRecord, ListRecord, SecretXtream, SeriesRecord } from '../domain/models';
import { xtreamEpisodeStableKey, xtreamSeriesStableKey } from '../domain/stableKeys';

export interface ParsedXtreamEpisode {
  xtreamEpisodeId: string;
  season: number;
  episode: number;
  title: string;
  containerExt: string;
  duration: string | null;
  plot: string;
  order: number;
}

export interface ParsedXtreamSeriesInfo {
  episodes: ParsedXtreamEpisode[];
  info: {
    plot?: string;
    cast?: string;
    director?: string;
    genre?: string;
    year?: string;
    rating?: string;
    cover?: string;
  };
}

function isAuthRejected(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const userInfo = (payload as Record<string, unknown>).user_info;
  if (!userInfo || typeof userInfo !== 'object') return false;
  const auth = (userInfo as Record<string, unknown>).auth;
  return auth === 0 || auth === '0' || auth === false || auth === 'false';
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Parsea la respuesta de get_series_info de Xtream Codes.
 * Tolera diferencias habituales entre paneles: episodios por clave de temporada,
 * season/episode_num ausentes, container_extension ausente, info en objetos anidados, etc.
 */
export function parseXtreamSeriesInfo(payload: unknown): ParsedXtreamSeriesInfo {
  if (isAuthRejected(payload)) throw new AppError('AUTH');
  const root = asObject(payload);
  if (!root) {
    throw new AppError('INVALID_FORMAT', 'El servidor Xtream devolvió un detalle de serie con un formato inesperado.');
  }

  const infoRaw = asObject(root.info);
  const info: ParsedXtreamSeriesInfo['info'] = {};
  if (infoRaw) {
    const plot = xtreamString(infoRaw.plot).trim();
    const cast = xtreamString(infoRaw.cast).trim();
    const director = xtreamString(infoRaw.director).trim();
    const genre = xtreamString(infoRaw.genre).trim();
    const year = (xtreamString(infoRaw.releaseDate) || xtreamString(infoRaw.release_date)).trim();
    const rating = (xtreamString(infoRaw.rating) || xtreamString(infoRaw.rating_5based)).trim();
    const cover = (xtreamString(infoRaw.cover) || xtreamString(infoRaw.cover_big)).trim();
    if (plot) info.plot = plot;
    if (cast) info.cast = cast;
    if (director) info.director = director;
    if (genre) info.genre = genre;
    if (year) info.year = year;
    if (rating) info.rating = rating;
    if (cover) info.cover = cover;
  }

  const episodesContainer = asObject(root.episodes);
  const episodes: ParsedXtreamEpisode[] = [];
  let order = 0;

  if (episodesContainer) {
    for (const [seasonKey, rawList] of Object.entries(episodesContainer)) {
      if (!Array.isArray(rawList)) continue;
      const seasonFromKey = parsePositiveInt(seasonKey) ?? 1;
      rawList.forEach((rawEpisode, index) => {
        const row = asObject(rawEpisode);
        if (!row) return;
        const xtreamEpisodeId = xtreamString(row.id ?? row.stream_id ?? row.episode_id);
        if (!xtreamEpisodeId) return;

        const infoObj = asObject(row.info);
        const season =
          parsePositiveInt(row.season) ?? parsePositiveInt(infoObj?.season) ?? seasonFromKey ?? 1;
        const episode =
          parsePositiveInt(row.episode_num) ??
          parsePositiveInt(row.episode) ??
          parsePositiveInt(row.ep) ??
          index + 1;

        const title = xtreamString(row.title).trim() || `Episodio ${episode}`;
        const containerExt =
          xtreamString(row.container_extension).replace(/^\./, '').trim().toLowerCase() || 'mp4';
        const duration =
          xtreamString(infoObj?.duration).trim() || xtreamString(row.duration).trim() || null;
        const plot = xtreamString(infoObj?.plot).trim() || xtreamString(row.plot).trim();

        episodes.push({
          xtreamEpisodeId,
          season,
          episode,
          title,
          containerExt,
          duration,
          plot,
          order,
        });
        order += 1;
      });
    }
  }

  episodes.sort((a, b) => a.season - b.season || a.episode - b.episode || a.order - b.order);
  // Reasignar order tras ordenar para que sea estable y creciente.
  episodes.forEach((episode, index) => {
    episode.order = index;
  });

  return { episodes, info };
}

export interface LoadXtreamSeriesDeps {
  fetchImpl?: typeof fetch;
  proxyBase?: string;
  proxyToken?: string;
  timeoutMs?: number;
}

/**
 * Descarga los episodios de una serie Xtream (get_series_info), los normaliza y los cachea
 * en IndexedDB para la generación activa. No guarda credenciales en el catálogo.
 */
export async function loadXtreamSeriesEpisodes(
  list: ListRecord,
  seriesId: string,
  secret: SecretXtream,
  deps: LoadXtreamSeriesDeps = {},
): Promise<{ series: SeriesRecord; episodes: EpisodeRecord[] }> {
  if (list.sourceType !== 'xtream') {
    throw new AppError('UNKNOWN', 'Esta serie no pertenece a una lista Xtream Codes.');
  }
  const series = await db.series.get(seriesId);
  if (!series || series.listId !== list.id || !series.xtreamSeriesId) {
    throw new AppError('UNKNOWN', 'La serie ya no existe en el catálogo actual.');
  }
  if (!list.activeGeneration || series.generation !== list.activeGeneration) {
    throw new AppError('UNKNOWN', 'La lista se actualizó. Vuelve a abrir la serie para cargar sus episodios.');
  }

  const client = new XtreamClient(
    { server: secret.server, username: secret.username, password: secret.password },
    {
      fetchImpl: deps.fetchImpl,
      proxyBase: deps.proxyBase,
      timeoutMs: deps.timeoutMs ?? 30_000,
      token: deps.proxyToken,
    },
  );
  const payload = await client.getSeriesInfo(series.xtreamSeriesId);
  const parsed = parseXtreamSeriesInfo(payload);

  return db.transaction('rw', [db.series, db.episodes, db.lists], async () => {
    const currentSeries = await db.series.get(seriesId);
    if (!currentSeries) {
      throw new AppError('UNKNOWN', 'La serie ya no existe en el catálogo actual.');
    }
    const currentList = await db.lists.get(list.id);
    if (
      !currentList ||
      !currentList.activeGeneration ||
      currentSeries.generation !== currentList.activeGeneration
    ) {
      throw new AppError('UNKNOWN', 'La lista se actualizó mientras se cargaban los episodios. Vuelve a abrir la serie.');
    }

    const nowIso = new Date().toISOString();
    const updatedSeries: SeriesRecord = {
      ...currentSeries,
      cover: parsed.info.cover || currentSeries.cover,
      plot: parsed.info.plot || currentSeries.plot,
      cast: parsed.info.cast || currentSeries.cast,
      director: parsed.info.director || currentSeries.director,
      genre: parsed.info.genre || currentSeries.genre,
      year: parsed.info.year || currentSeries.year,
      rating: parsed.info.rating || currentSeries.rating,
      episodeCount: parsed.episodes.length,
    };

    const seriesStableKey =
      currentSeries.stableKey ||
      xtreamSeriesStableKey(currentSeries.xtreamSeriesId ?? currentSeries.id);
    const usedIds = new Set<string>();
    const episodeRecords: EpisodeRecord[] = parsed.episodes.map((episode, index) => {
      let id = `${currentSeries.id}|x|${episode.xtreamEpisodeId}`;
      if (usedIds.has(id)) id = `${id}|${index}`;
      usedIds.add(id);
      return {
        id,
        listId: currentList.id,
        generation: currentSeries.generation,
        stableKey: xtreamEpisodeStableKey(seriesStableKey, episode.xtreamEpisodeId),
        seriesId: currentSeries.id,
        season: episode.season,
        episode: episode.episode,
        title: episode.title,
        streamUrl: null,
        xtreamEpisodeId: episode.xtreamEpisodeId,
        containerExt: episode.containerExt,
        duration: episode.duration,
        plot: episode.plot,
        httpUserAgent: '',
        httpReferrer: '',
        order: episode.order,
      };
    });

    await db.episodes.where('seriesId').equals(currentSeries.id).delete();
    if (episodeRecords.length > 0) await db.episodes.bulkPut(episodeRecords);
    await db.series.put(updatedSeries);

    const totalEpisodes = await db.episodes
      .where('[listId+generation]')
      .equals([currentList.id, currentList.activeGeneration])
      .count();
    await db.lists.update(currentList.id, {
      counts: { ...currentList.counts, episodes: totalEpisodes },
      updatedAt: nowIso,
    });

    return { series: updatedSeries, episodes: episodeRecords };
  });
}
