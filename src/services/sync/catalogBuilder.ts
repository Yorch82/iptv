import {
  classifyEntry,
  cleanFallbackSeriesTitle,
  groupKeyFor,
} from '../../domain/classification';
import type {
  CatalogItemRecord,
  ContentKind,
  EpisodeRecord,
  GroupOverrideRecord,
  GroupRecord,
  ListCounts,
  SeriesRecord,
} from '../../domain/models';
import {
  m3uEpisodeStableKey,
  m3uItemStableKey,
  m3uSeriesStableKey,
  xtreamItemStableKey,
  xtreamSeriesStableKey,
} from '../../domain/stableKeys';
import { cleanSpaces, normalizeText } from '../../domain/text';
import type { M3uEntry } from '../../data/parsers/m3u';
import {
  xtreamString,
  type XtreamCategory,
  type XtreamRaw,
} from '../../data/sources/xtreamClient';

export interface BufferBatch {
  items: CatalogItemRecord[];
  episodes: EpisodeRecord[];
}

export interface FinalizedCatalog {
  groups: GroupRecord[];
  series: SeriesRecord[];
  counts: ListCounts;
}

const XTREAM_FALLBACK_GROUP = 'Sin categoría';

/**
 * Construye el catálogo normalizado de una generación mientras se procesan lotes.
 * Mantiene contadores de grupos, agrupación de series y contadores de episodios.
 */
export class CatalogBuilder {
  private readonly listId: string;
  private readonly generation: string;
  private readonly overrides: Map<string, ContentKind>;

  private readonly groupsById = new Map<string, GroupRecord>();
  private readonly groupsByKey = new Map<string, GroupRecord>();
  private readonly xtreamGroupIds = new Map<string, string>();
  private readonly seriesByKey = new Map<string, SeriesRecord>();
  private readonly episodeCounters = new Map<string, Map<number, number>>();

  private groupOrder = 0;
  private itemOrder = 0;
  private seriesOrder = 0;
  private episodeOrder = 0;
  private liveCount = 0;
  private movieCount = 0;
  private episodeCount = 0;

  constructor(params: { listId: string; generation: string; overrides?: GroupOverrideRecord[] }) {
    this.listId = params.listId;
    this.generation = params.generation;
    this.overrides = new Map();
    for (const override of params.overrides ?? []) {
      this.overrides.set(override.groupKey, override.kind);
    }
  }

  // ---------------------------------------------------------------------------
  // Grupos
  // ---------------------------------------------------------------------------

  private ensureGroup(kind: ContentKind, rawGroupName: string): GroupRecord {
    const name = cleanSpaces(rawGroupName) || 'Sin grupo';
    const key = groupKeyFor(name);
    const mapKey = `${kind}|${key}`;
    let group = this.groupsByKey.get(mapKey);
    if (!group) {
      group = {
        id: `${this.listId}|${this.generation}|g|${kind}|${key}`,
        listId: this.listId,
        generation: this.generation,
        kind,
        key,
        name,
        count: 0,
        order: this.groupOrder,
      };
      this.groupOrder += 1;
      this.groupsByKey.set(mapKey, group);
      this.groupsById.set(group.id, group);
    }
    return group;
  }

  // ---------------------------------------------------------------------------
  // M3U
  // ---------------------------------------------------------------------------

  ingestM3uEntries(entries: M3uEntry[]): BufferBatch {
    const items: CatalogItemRecord[] = [];
    const episodes: EpisodeRecord[] = [];

    for (const entry of entries) {
      const rawGroup = entry.groupTitle || 'Sin grupo';
      const overrideKind = this.overrides.get(groupKeyFor(rawGroup)) ?? null;
      const classification = classifyEntry(
        { name: entry.name, groupTitle: rawGroup, streamUrl: entry.streamUrl },
        { overrideKind },
      );

      if (classification.kind === 'series') {
        this.addM3uEpisode(entry, rawGroup, classification.series, episodes);
      } else {
        const group = this.ensureGroup(classification.kind, rawGroup);
        group.count += 1;
        if (classification.kind === 'live') this.liveCount += 1;
        else this.movieCount += 1;

        const name = cleanSpaces(entry.name) || 'Sin título';
        const order = this.itemOrder;
        this.itemOrder += 1;
        items.push({
          id: `${this.listId}|${this.generation}|i|${order}`,
          listId: this.listId,
          generation: this.generation,
          stableKey: m3uItemStableKey(name, entry.streamUrl),
          kind: classification.kind,
          groupId: group.id,
          groupKey: group.key,
          groupName: group.name,
          name,
          nameNorm: normalizeText(name),
          logo: entry.tvgLogo,
          tvgId: entry.tvgId,
          tvgName: entry.tvgName || name,
          streamUrl: entry.streamUrl,
          xtreamStreamId: null,
          xtreamKind: null,
          containerExt: null,
          rating: null,
          httpUserAgent: entry.httpUserAgent || '',
          httpReferrer: entry.httpReferrer || '',
          order,
        });
      }
    }

    return { items, episodes };
  }

  private addM3uEpisode(
    entry: M3uEntry,
    rawGroup: string,
    match: ReturnType<typeof classifyEntry>['series'],
    episodes: EpisodeRecord[],
  ): void {
    const group = this.ensureGroup('series', rawGroup);
    const displaySeriesTitle = match?.seriesTitle || cleanFallbackSeriesTitle(entry.name);
    const seriesTitle = cleanSpaces(displaySeriesTitle) || 'Serie sin título';
    const seriesKey = normalizeText(seriesTitle) || 'serie-sin-titulo';
    const mapKey = `${group.id}|${seriesKey}`;

    let series = this.seriesByKey.get(mapKey);
    if (!series) {
      series = {
        id: `${this.listId}|${this.generation}|ser|${group.key}|${seriesKey}`,
        listId: this.listId,
        generation: this.generation,
        stableKey: m3uSeriesStableKey(group.key, seriesKey),
        groupId: group.id,
        groupKey: group.key,
        groupName: group.name,
        name: seriesTitle,
        nameNorm: normalizeText(seriesTitle),
        cover: entry.tvgLogo,
        plot: '',
        cast: '',
        director: '',
        genre: '',
        year: '',
        rating: '',
        xtreamSeriesId: null,
        episodeCount: 0,
        order: this.seriesOrder,
      };
      this.seriesOrder += 1;
      group.count += 1;
      this.seriesByKey.set(mapKey, series);
    } else if (!series.cover && entry.tvgLogo) {
      series.cover = entry.tvgLogo;
    }

    const season = match?.season ?? 1;
    let seasonCounters = this.episodeCounters.get(series.id);
    if (!seasonCounters) {
      seasonCounters = new Map<number, number>();
      this.episodeCounters.set(series.id, seasonCounters);
    }
    const previousMax = seasonCounters.get(season) ?? 0;
    const episodeNumber = match?.episode ?? previousMax + 1;
    seasonCounters.set(season, Math.max(previousMax, episodeNumber));

    const order = this.episodeOrder;
    this.episodeOrder += 1;
    const episodeTitle = match?.episodeTitle?.trim() || `Episodio ${episodeNumber}`;

    episodes.push({
      id: `${series.id}|s${season}e${episodeNumber}|${order}`,
      listId: this.listId,
      generation: this.generation,
      stableKey: m3uEpisodeStableKey(
        series.stableKey,
        season,
        episodeNumber,
        episodeTitle,
        entry.streamUrl,
      ),
      seriesId: series.id,
      season,
      episode: episodeNumber,
      title: episodeTitle,
      streamUrl: entry.streamUrl,
      xtreamEpisodeId: null,
      containerExt: null,
      duration: null,
      plot: '',
      httpUserAgent: entry.httpUserAgent || '',
      httpReferrer: entry.httpReferrer || '',
      order,
    });

    series.episodeCount += 1;
    this.episodeCount += 1;
  }

  // ---------------------------------------------------------------------------
  // Xtream Codes
  // ---------------------------------------------------------------------------

  /**
   * En Xtream solo se permiten correcciones manuales entre Directo y Películas.
   * Las categorías de series siempre se resuelven como series.
   */
  private xtreamEffectiveKind(endpointKind: ContentKind, categoryName: string): ContentKind {
    if (endpointKind === 'series') return 'series';
    const override = this.overrides.get(groupKeyFor(categoryName));
    return override === 'live' || override === 'movie' ? override : endpointKind;
  }

  registerXtreamCategories(kind: ContentKind, categories: XtreamCategory[]): void {
    for (const category of categories) {
      const group = this.ensureGroup(this.xtreamEffectiveKind(kind, category.name), category.name);
      this.xtreamGroupIds.set(`${kind}:${category.id}`, group.id);
    }
  }

  private resolveXtreamGroup(kind: ContentKind, categoryId: string): GroupRecord {
    const mapKey = `${kind}:${categoryId}`;
    const groupId = categoryId ? this.xtreamGroupIds.get(mapKey) : undefined;
    if (groupId) {
      const group = this.groupsById.get(groupId);
      if (group) return group;
    }
    const fallback = this.ensureGroup(
      this.xtreamEffectiveKind(kind, XTREAM_FALLBACK_GROUP),
      XTREAM_FALLBACK_GROUP,
    );
    if (categoryId) this.xtreamGroupIds.set(mapKey, fallback.id);
    return fallback;
  }

  ingestXtreamLive(streams: XtreamRaw[]): BufferBatch {
    const items: CatalogItemRecord[] = [];
    for (const raw of streams) {
      const streamId = xtreamString(raw.stream_id);
      if (!streamId) continue;
      const group = this.resolveXtreamGroup('live', xtreamString(raw.category_id));
      const effectiveKind: 'live' | 'movie' = group.kind === 'movie' ? 'movie' : 'live';
      const name = cleanSpaces(xtreamString(raw.name)) || 'Sin título';
      const order = this.itemOrder;
      this.itemOrder += 1;
      group.count += 1;
      if (effectiveKind === 'live') this.liveCount += 1;
      else this.movieCount += 1;
      items.push({
        id: `${this.listId}|${this.generation}|i|${order}`,
        listId: this.listId,
        generation: this.generation,
        stableKey: xtreamItemStableKey('live', streamId),
        kind: effectiveKind,
        groupId: group.id,
        groupKey: group.key,
        groupName: group.name,
        name,
        nameNorm: normalizeText(name),
        logo: xtreamString(raw.stream_icon),
        tvgId: xtreamString(raw.epg_channel_id),
        tvgName: name,
        streamUrl: null,
        xtreamStreamId: streamId,
        xtreamKind: 'live',
        containerExt: 'ts',
        rating: null,
        httpUserAgent: '',
        httpReferrer: '',
        order,
      });
    }
    return { items, episodes: [] };
  }

  ingestXtreamVod(streams: XtreamRaw[]): BufferBatch {
    const items: CatalogItemRecord[] = [];
    for (const raw of streams) {
      const streamId = xtreamString(raw.stream_id);
      if (!streamId) continue;
      const group = this.resolveXtreamGroup('movie', xtreamString(raw.category_id));
      const effectiveKind: 'live' | 'movie' = group.kind === 'live' ? 'live' : 'movie';
      const name = cleanSpaces(xtreamString(raw.name)) || 'Sin título';
      const order = this.itemOrder;
      this.itemOrder += 1;
      group.count += 1;
      if (effectiveKind === 'live') this.liveCount += 1;
      else this.movieCount += 1;
      items.push({
        id: `${this.listId}|${this.generation}|i|${order}`,
        listId: this.listId,
        generation: this.generation,
        stableKey: xtreamItemStableKey('movie', streamId),
        kind: effectiveKind,
        groupId: group.id,
        groupKey: group.key,
        groupName: group.name,
        name,
        nameNorm: normalizeText(name),
        logo: xtreamString(raw.stream_icon) || xtreamString(raw.movie_image),
        tvgId: '',
        tvgName: '',
        streamUrl: null,
        xtreamStreamId: streamId,
        xtreamKind: 'movie',
        containerExt: xtreamString(raw.container_extension) || 'mp4',
        rating: xtreamString(raw.rating) || xtreamString(raw.rating_5based) || null,
        httpUserAgent: '',
        httpReferrer: '',
        order,
      });
    }
    return { items, episodes: [] };
  }

  ingestXtreamSeries(seriesRows: XtreamRaw[]): BufferBatch {
    for (const raw of seriesRows) {
      const xtreamSeriesId = xtreamString(raw.series_id);
      if (!xtreamSeriesId) continue;
      const group = this.resolveXtreamGroup('series', xtreamString(raw.category_id));
      const name = cleanSpaces(xtreamString(raw.name)) || 'Serie sin título';
      const mapKey = `${group.id}|xtream|${xtreamSeriesId}`;
      if (this.seriesByKey.has(mapKey)) continue;

      const order = this.seriesOrder;
      this.seriesOrder += 1;
      group.count += 1;
      this.seriesByKey.set(mapKey, {
        id: `${this.listId}|${this.generation}|ser|x|${xtreamSeriesId}`,
        listId: this.listId,
        generation: this.generation,
        stableKey: xtreamSeriesStableKey(xtreamSeriesId),
        groupId: group.id,
        groupKey: group.key,
        groupName: group.name,
        name,
        nameNorm: normalizeText(name),
        cover: xtreamString(raw.cover) || xtreamString(raw.cover_big),
        plot: xtreamString(raw.plot),
        cast: xtreamString(raw.cast),
        director: xtreamString(raw.director),
        genre: xtreamString(raw.genre),
        year: xtreamString(raw.releaseDate) || xtreamString(raw.release_date),
        rating: xtreamString(raw.rating) || xtreamString(raw.rating_5based),
        xtreamSeriesId,
        episodeCount: 0,
        order,
      });
    }
    return { items: [], episodes: [] };
  }

  // ---------------------------------------------------------------------------
  // Cierre
  // ---------------------------------------------------------------------------

  finalize(): FinalizedCatalog {
    const groups = Array.from(this.groupsById.values())
      .filter((group) => group.count > 0)
      .sort((a, b) => a.order - b.order);

    const series = Array.from(this.seriesByKey.values()).sort((a, b) => a.order - b.order);

    const counts: ListCounts = {
      live: this.liveCount,
      movies: this.movieCount,
      series: series.length,
      episodes: this.episodeCount,
      total: this.liveCount + this.movieCount + series.length,
      groups: groups.length,
    };

    return { groups, series, counts };
  }
}
