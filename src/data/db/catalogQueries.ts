import Dexie from 'dexie';
import type {
  CatalogItemRecord,
  ContentKind,
  EpisodeRecord,
  GroupRecord,
  SeriesRecord,
} from '../../domain/models';
import { db } from './database';

/** Grupos de una sección (live/movie/series) en el orden original de la lista. */
export async function getGroupsByKind(
  listId: string,
  generation: string,
  kind: ContentKind,
): Promise<GroupRecord[]> {
  const groups = await db.groups
    .where('[listId+generation+kind]')
    .equals([listId, generation, kind])
    .toArray();
  return groups.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'es'));
}

/** Página de canales/películas ordenada por `order`. groupId null = todos los del tipo. */
export async function getItemsPage(params: {
  listId: string;
  generation: string;
  kind: 'live' | 'movie';
  groupId: string | null;
  offset: number;
  limit: number;
}): Promise<CatalogItemRecord[]> {
  const { listId, generation, kind, groupId, offset, limit } = params;
  if (groupId) {
    return db.items
      .where('[listId+generation+groupId+order]')
      .between([listId, generation, groupId, Dexie.minKey], [listId, generation, groupId, Dexie.maxKey])
      .offset(offset)
      .limit(limit)
      .toArray();
  }
  return db.items
    .where('[listId+generation+kind+order]')
    .between([listId, generation, kind, Dexie.minKey], [listId, generation, kind, Dexie.maxKey])
    .offset(offset)
    .limit(limit)
    .toArray();
}

/** Página de series ordenada por `order`. groupId null = todas las de la lista. */
export async function getSeriesPage(params: {
  listId: string;
  generation: string;
  groupId: string | null;
  offset: number;
  limit: number;
}): Promise<SeriesRecord[]> {
  const { listId, generation, groupId, offset, limit } = params;
  if (groupId) {
    return db.series
      .where('[listId+generation+groupId+order]')
      .between([listId, generation, groupId, Dexie.minKey], [listId, generation, groupId, Dexie.maxKey])
      .offset(offset)
      .limit(limit)
      .toArray();
  }
  return db.series
    .where('[listId+generation+order]')
    .between([listId, generation, Dexie.minKey], [listId, generation, Dexie.maxKey])
    .offset(offset)
    .limit(limit)
    .toArray();
}

export interface AdjacentItemParams {
  listId: string;
  generation: string;
  kind: 'live' | 'movie';
  groupId: string | null;
  order: number;
  direction: 'next' | 'prev';
  /** Si no hay más elementos en ese sentido, vuelve al principio/final (por defecto true). */
  wrap?: boolean;
}

/**
 * Elemento anterior/siguiente en el orden del catálogo para el zapping, usando los índices
 * `[listId+generation+groupId+order]` o `[listId+generation+kind+order]`.
 */
export async function getAdjacentItem(params: AdjacentItemParams): Promise<CatalogItemRecord | null> {
  const { listId, generation, kind, groupId, order, direction, wrap = true } = params;
  const indexName = groupId ? '[listId+generation+groupId+order]' : '[listId+generation+kind+order]';
  const prefix = groupId ? [listId, generation, groupId] : [listId, generation, kind];
  const lower = [...prefix, Dexie.minKey];
  const upper = [...prefix, Dexie.maxKey];
  const current = [...prefix, order];

  if (direction === 'next') {
    const next = await db.items.where(indexName).between(current, upper, false, false).first();
    if (next) return next;
    if (!wrap) return null;
    return (await db.items.where(indexName).between(lower, upper).first()) ?? null;
  }

  const previous = await db.items.where(indexName).between(lower, current, false, false).last();
  if (previous) return previous;
  if (!wrap) return null;
  return (await db.items.where(indexName).between(lower, upper).last()) ?? null;
}

export async function getItemById(id: string): Promise<CatalogItemRecord | undefined> {
  return db.items.get(id);
}

export async function getSeriesById(id: string): Promise<SeriesRecord | undefined> {
  return db.series.get(id);
}

export async function getGroupById(id: string): Promise<GroupRecord | undefined> {
  return db.groups.get(id);
}

export async function getGroupByKey(
  listId: string,
  generation: string,
  kind: ContentKind,
  key: string,
): Promise<GroupRecord | undefined> {
  return db.groups.get(`${listId}|${generation}|g|${kind}|${key}`);
}

/** Todos los episodios de una serie, ordenados por temporada, episodio y orden original. */
export async function getEpisodesForSeries(seriesId: string): Promise<EpisodeRecord[]> {
  const episodes = await db.episodes.where('seriesId').equals(seriesId).toArray();
  return episodes.sort((a, b) => a.season - b.season || a.episode - b.episode || a.order - b.order);
}

export function sortEpisodes(episodes: EpisodeRecord[]): EpisodeRecord[] {
  return episodes
    .slice()
    .sort((a, b) => a.season - b.season || a.episode - b.episode || a.order - b.order);
}
