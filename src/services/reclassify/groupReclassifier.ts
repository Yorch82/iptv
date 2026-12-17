import { db } from '../../data/db/database';
import { cleanFallbackSeriesTitle, extractSeriesMatch } from '../../domain/classification';
import { AppError } from '../../domain/errors';
import type {
  CatalogItemRecord,
  ContentKind,
  EpisodeRecord,
  GroupOverrideRecord,
  GroupRecord,
  ListCounts,
  SeriesRecord,
  SourceType,
} from '../../domain/models';
import {
  m3uEpisodeStableKey,
  m3uItemStableKey,
  m3uSeriesStableKey,
} from '../../domain/stableKeys';
import { cleanSpaces, normalizeText } from '../../domain/text';

export interface ReclassifyGroupParams {
  listId: string;
  groupKey: string;
  targetKind: ContentKind;
  now?: () => Date;
}

export interface ReclassifyGroupResult {
  counts: ListCounts;
  /** Elementos de origen transformados (elementos o series, según el caso). */
  moved: number;
  groupName: string;
}

/** Reglas de corrección manual según el tipo de fuente. */
export function canOverrideGroup(
  sourceType: SourceType,
  currentKind: ContentKind,
  targetKind: ContentKind,
): boolean {
  if (currentKind === targetKind) return true;
  if (sourceType !== 'xtream') return true;
  // En Xtream las series se definen en el servidor; solo se permite intercambiar Directo ↔ Películas.
  return currentKind !== 'series' && targetKind !== 'series';
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

async function moveItemsGroup(
  listId: string,
  generation: string,
  source: GroupRecord,
  target: GroupRecord,
): Promise<number> {
  const items = await db.items
    .where('[listId+generation+groupId]')
    .equals([listId, generation, source.id])
    .toArray();
  if (items.length === 0) return 0;

  const targetItemKind: 'live' | 'movie' = target.kind === 'live' ? 'live' : 'movie';
  const updated: CatalogItemRecord[] = items.map((item) => ({
    ...item,
    kind: targetItemKind,
    groupId: target.id,
    groupKey: target.key,
    groupName: target.name,
  }));
  await db.items.bulkPut(updated);
  target.count += updated.length;
  return items.length;
}

async function groupItemsAsSeries(
  listId: string,
  generation: string,
  source: GroupRecord,
  target: GroupRecord,
  nextOrder: () => number,
): Promise<number> {
  const items = await db.items
    .where('[listId+generation+groupId]')
    .equals([listId, generation, source.id])
    .toArray();
  if (items.length === 0) return 0;
  items.sort((a, b) => a.order - b.order);

  const existingSeries = await db.series
    .where('[listId+generation+groupId]')
    .equals([listId, generation, target.id])
    .toArray();
  const seriesByKey = new Map<string, SeriesRecord>();
  const touchedSeries = new Map<string, SeriesRecord>();
  const episodeMax = new Map<string, Map<number, number>>();

  for (const series of existingSeries) {
    seriesByKey.set(normalizeText(series.name), series);
    const map = new Map<number, number>();
    const episodes = await db.episodes.where('seriesId').equals(series.id).toArray();
    for (const episode of episodes) {
      map.set(episode.season, Math.max(map.get(episode.season) ?? 0, episode.episode));
    }
    episodeMax.set(series.id, map);
  }

  const newEpisodes: EpisodeRecord[] = [];

  for (const item of items) {
    const match = extractSeriesMatch(item.name);
    const seriesTitle =
      cleanSpaces(match?.seriesTitle || cleanFallbackSeriesTitle(item.name)) || 'Serie sin título';
    const seriesKey = normalizeText(seriesTitle) || 'serie-sin-titulo';
    let series = seriesByKey.get(seriesKey);

    if (!series) {
      series = {
        id: `${listId}|${generation}|ser|${target.key}|${seriesKey}`,
        listId,
        generation,
        stableKey: m3uSeriesStableKey(target.key, seriesKey),
        groupId: target.id,
        groupKey: target.key,
        groupName: target.name,
        name: seriesTitle,
        nameNorm: seriesKey,
        cover: item.logo,
        plot: '',
        cast: '',
        director: '',
        genre: '',
        year: '',
        rating: '',
        xtreamSeriesId: null,
        episodeCount: 0,
        order: nextOrder(),
      };
      seriesByKey.set(seriesKey, series);
      episodeMax.set(series.id, new Map());
      target.count += 1;
      touchedSeries.set(series.id, series);
    } else if (!series.cover && item.logo) {
      series.cover = item.logo;
      touchedSeries.set(series.id, series);
    }

    const season = match?.season ?? 1;
    const seasonMap = episodeMax.get(series.id) ?? new Map<number, number>();
    episodeMax.set(series.id, seasonMap);
    const previousMax = seasonMap.get(season) ?? 0;
    const episodeNumber = match?.episode ?? previousMax + 1;
    seasonMap.set(season, Math.max(previousMax, episodeNumber));

    const episodeTitle = match?.episodeTitle?.trim() || item.name;
    newEpisodes.push({
      id: `${series.id}|r|${crypto.randomUUID()}`,
      listId,
      generation,
      stableKey: m3uEpisodeStableKey(
        series.stableKey,
        season,
        episodeNumber,
        episodeTitle,
        item.streamUrl,
      ),
      seriesId: series.id,
      season,
      episode: episodeNumber,
      title: episodeTitle,
      streamUrl: item.streamUrl,
      xtreamEpisodeId: null,
      containerExt: item.containerExt,
      duration: null,
      plot: '',
      httpUserAgent: item.httpUserAgent || '',
      httpReferrer: item.httpReferrer || '',
      order: nextOrder(),
    });
    series.episodeCount += 1;
    touchedSeries.set(series.id, series);
  }

  if (touchedSeries.size > 0) await db.series.bulkPut(Array.from(touchedSeries.values()));
  if (newEpisodes.length > 0) await db.episodes.bulkPut(newEpisodes);
  await db.items.bulkDelete(items.map((item) => item.id));
  return items.length;
}

async function flattenSeriesGroup(
  listId: string,
  generation: string,
  source: GroupRecord,
  target: GroupRecord,
  nextOrder: () => number,
): Promise<number> {
  const seriesList = await db.series
    .where('[listId+generation+groupId]')
    .equals([listId, generation, source.id])
    .toArray();
  if (seriesList.length === 0) return 0;
  seriesList.sort((a, b) => a.order - b.order);

  const targetItemKind: 'live' | 'movie' = target.kind === 'live' ? 'live' : 'movie';
  const newItems: CatalogItemRecord[] = [];
  const seriesIds: string[] = [];

  for (const series of seriesList) {
    seriesIds.push(series.id);
    const episodes = await db.episodes.where('seriesId').equals(series.id).toArray();
    episodes.sort((a, b) => a.season - b.season || a.episode - b.episode || a.order - b.order);
    if (episodes.length === 0) continue;

    for (const episode of episodes) {
      const isFallbackSingle =
        series.episodeCount <= 1 && /^Episodio \d+$/i.test(episode.title.trim());
      const name = isFallbackSingle
        ? series.name
        : `${series.name} T${pad2(episode.season)}E${pad2(episode.episode)}${
            episode.title ? ` - ${episode.title}` : ''
          }`;
      const cleanName = cleanSpaces(name);
      const streamUrl = episode.streamUrl;
      newItems.push({
        id: `${listId}|${generation}|ri|${crypto.randomUUID()}`,
        listId,
        generation,
        stableKey: m3uItemStableKey(cleanName, streamUrl ?? ''),
        kind: targetItemKind,
        groupId: target.id,
        groupKey: target.key,
        groupName: target.name,
        name: cleanName,
        nameNorm: normalizeText(cleanName),
        logo: series.cover,
        tvgId: '',
        tvgName: series.name,
        streamUrl: episode.streamUrl,
        xtreamStreamId: null,
        xtreamKind: null,
        containerExt: episode.containerExt,
        rating: series.rating || null,
        httpUserAgent: episode.httpUserAgent || '',
        httpReferrer: episode.httpReferrer || '',
        order: nextOrder(),
      });
    }
  }

  if (newItems.length > 0) await db.items.bulkPut(newItems);
  for (const seriesId of seriesIds) {
    await db.episodes.where('seriesId').equals(seriesId).delete();
  }
  if (seriesIds.length > 0) await db.series.bulkDelete(seriesIds);
  target.count += newItems.length;
  return seriesList.length;
}

/**
 * Aplica una corrección manual de categoría a un grupo del catálogo activo sin volver a descargar
 * la lista. Es atómica (una única transacción Dexie): o se aplica completa o no cambia nada.
 */
export async function reclassifyGroup(params: ReclassifyGroupParams): Promise<ReclassifyGroupResult> {
  const { listId, groupKey, targetKind } = params;
  const now = params.now ?? (() => new Date());

  return db.transaction(
    'rw',
    [db.lists, db.groups, db.items, db.series, db.episodes, db.overrides],
    async () => {
      const list = await db.lists.get(listId);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');
      const generation = list.activeGeneration;
      if (!generation) {
        throw new AppError(
          'UNKNOWN',
          'La lista todavía no tiene catálogo. Actualízala antes de corregir grupos.',
        );
      }

      const groups = await db.groups
        .where('[listId+generation]')
        .equals([listId, generation])
        .toArray();
      const sameKeyGroups = groups.filter((group) => group.key === groupKey);
      if (sameKeyGroups.length === 0) {
        throw new AppError(
          'UNKNOWN',
          'El grupo ya no existe en el catálogo actual. Actualiza la vista e inténtalo de nuevo.',
        );
      }

      const targetExisting = sameKeyGroups.find((group) => group.kind === targetKind) ?? null;
      const sourceGroups = sameKeyGroups.filter((group) => group.kind !== targetKind);
      const displayName = targetExisting?.name ?? sameKeyGroups[0]!.name;

      for (const source of sourceGroups) {
        if (!canOverrideGroup(list.sourceType, source.kind, targetKind)) {
          throw new AppError(
            'UNKNOWN',
            'En Xtream Codes las series vienen definidas por el servidor: solo puedes intercambiar grupos entre Directo y Películas.',
          );
        }
      }

      const overrideId = `${listId}|${groupKey}`;
      const existingOverride = await db.overrides.get(overrideId);
      const saveOverride = async (): Promise<void> => {
        const record: GroupOverrideRecord = {
          id: overrideId,
          listId,
          groupKey,
          groupName: displayName,
          kind: targetKind,
          createdAt: existingOverride?.createdAt ?? now().toISOString(),
        };
        await db.overrides.put(record);
      };

      if (sourceGroups.length === 0) {
        await saveOverride();
        return { counts: list.counts, moved: 0, groupName: displayName };
      }

      let targetGroup: GroupRecord;
      if (targetExisting) {
        targetGroup = targetExisting;
      } else {
        const maxOrder = groups.reduce((max, group) => Math.max(max, group.order), -1);
        targetGroup = {
          id: `${listId}|${generation}|g|${targetKind}|${groupKey}`,
          listId,
          generation,
          kind: targetKind,
          key: groupKey,
          name: displayName,
          count: 0,
          order: maxOrder + 1,
        };
      }

      const orderBase = Date.now();
      let orderOffset = 0;
      const nextOrder = (): number => {
        orderOffset += 1;
        return orderBase + orderOffset;
      };

      let moved = 0;
      for (const source of sourceGroups) {
        if (source.kind === 'series') {
          moved += await flattenSeriesGroup(listId, generation, source, targetGroup, nextOrder);
        } else if (targetKind === 'series') {
          moved += await groupItemsAsSeries(listId, generation, source, targetGroup, nextOrder);
        } else {
          moved += await moveItemsGroup(listId, generation, source, targetGroup);
        }
      }

      await db.groups.bulkDelete(sourceGroups.map((group) => group.id));
      if (targetGroup.count > 0) await db.groups.put(targetGroup);
      await saveOverride();

      // Recuento exacto usando índices.
      const pair = [listId, generation];
      const live = await db.items
        .where('[listId+generation+kind]')
        .equals([listId, generation, 'live'])
        .count();
      const movies = await db.items
        .where('[listId+generation+kind]')
        .equals([listId, generation, 'movie'])
        .count();
      const series = await db.series.where('[listId+generation]').equals(pair).count();
      const episodes = await db.episodes.where('[listId+generation]').equals(pair).count();
      const groupCount = await db.groups.where('[listId+generation]').equals(pair).count();

      const counts: ListCounts = {
        live,
        movies,
        series,
        episodes,
        total: live + movies + series,
        groups: groupCount,
      };
      await db.lists.update(listId, { counts, updatedAt: now().toISOString() });

      return { counts, moved, groupName: displayName };
    },
  );
}
