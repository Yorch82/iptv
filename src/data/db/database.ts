import Dexie, { type Table } from 'dexie';
import type {
  CatalogItemRecord,
  EpisodeRecord,
  EpgProgramRecord,
  FavoriteRecord,
  GroupOverrideRecord,
  GroupRecord,
  HistoryRecord,
  ListRecord,
  ProgressRecord,
  SeriesRecord,
  VaultRecord,
} from '../../domain/models';
import {
  legacyEpisodeStableKey,
  legacyItemStableKey,
  legacySeriesStableKey,
} from '../../domain/stableKeys';

/**
 * Base de datos local (IndexedDB vía Dexie).
 *
 * Índices pensados para:
 * - cambiar de lista activa y limpiar generaciones antiguas: [listId+generation], listId
 * - navegar por categorías: [listId+generation+kind], [listId+generation+groupId]
 * - búsqueda por nombre normalizado: nameNorm
 * - episodios por serie/temporada: [seriesId+season+episode]
 *
 * `src/workers/sync.worker.ts` escribe en esta misma base desde el worker.
 */
export class ButacaDatabase extends Dexie {
  lists!: Table<ListRecord, string>;
  groups!: Table<GroupRecord, string>;
  items!: Table<CatalogItemRecord, string>;
  series!: Table<SeriesRecord, string>;
  episodes!: Table<EpisodeRecord, string>;
  overrides!: Table<GroupOverrideRecord, string>;
  vault!: Table<VaultRecord, string>;
  favorites!: Table<FavoriteRecord, string>;
  progress!: Table<ProgressRecord, string>;
  history!: Table<HistoryRecord, string>;
  epgPrograms!: Table<EpgProgramRecord, string>;

  constructor(name = 'butaca') {
    super(name);
    this.version(1).stores({
      lists: 'id, name, activeGeneration, createdAt, updatedAt',
      groups: 'id, listId, [listId+generation], [listId+generation+kind]',
      items:
        'id, listId, [listId+generation], [listId+generation+kind], [listId+generation+groupId], kind, nameNorm',
      series: 'id, listId, [listId+generation], [listId+generation+groupId], nameNorm, xtreamSeriesId',
      episodes: 'id, listId, [listId+generation], seriesId, [seriesId+season+episode]',
      overrides: 'id, listId, groupKey',
      vault: 'id',
    });

    // v2: índices con `order` para paginar categorías manteniendo el orden original.
    this.version(2).stores({
      lists: 'id, name, activeGeneration, createdAt, updatedAt',
      groups: 'id, listId, [listId+generation], [listId+generation+kind]',
      items:
        'id, listId, [listId+generation], [listId+generation+kind], [listId+generation+groupId], [listId+generation+kind+order], [listId+generation+groupId+order], kind, nameNorm',
      series:
        'id, listId, [listId+generation], [listId+generation+groupId], [listId+generation+order], [listId+generation+groupId+order], nameNorm, xtreamSeriesId',
      episodes: 'id, listId, [listId+generation], seriesId, [seriesId+season+episode]',
      overrides: 'id, listId, groupKey',
      vault: 'id',
    });

    // v3: claves estables de contenido + biblioteca personal (favoritos, progreso, historial).
    this.version(3)
      .stores({
        lists: 'id, name, activeGeneration, createdAt, updatedAt',
        groups: 'id, listId, [listId+generation], [listId+generation+kind]',
        items:
          'id, listId, stableKey, [listId+generation], [listId+generation+kind], [listId+generation+groupId], [listId+generation+kind+order], [listId+generation+groupId+order], kind, nameNorm',
        series:
          'id, listId, stableKey, [listId+generation], [listId+generation+groupId], [listId+generation+order], [listId+generation+groupId+order], nameNorm, xtreamSeriesId',
        episodes: 'id, listId, stableKey, [listId+generation], seriesId, [seriesId+season+episode]',
        overrides: 'id, listId, groupKey',
        vault: 'id',
        favorites: 'id, listId, stableKey, entityType, [listId+entityType], createdAt',
        progress: 'id, listId, stableKey, kind, seriesStableKey, updatedAt',
        history: 'id, listId, stableKey, entityType, lastWatchedAt, [listId+entityType]',
      })
      .upgrade(async (tx) => {
        // Rellena stableKey en catálogos creados con versiones anteriores para no perder biblioteca.
        const itemsTable = tx.table('items');
        await itemsTable.toCollection().modify((item: CatalogItemRecord) => {
          if (!item.stableKey) item.stableKey = legacyItemStableKey(item);
        });
        const seriesTable = tx.table('series');
        await seriesTable.toCollection().modify((series: SeriesRecord) => {
          if (!series.stableKey) series.stableKey = legacySeriesStableKey(series);
        });
        const seriesKeys = new Map<string, string>();
        await seriesTable.toCollection().each((series: SeriesRecord) => {
          seriesKeys.set(series.id, series.stableKey);
        });
        await tx
          .table('episodes')
          .toCollection()
          .modify((episode: EpisodeRecord) => {
            if (!episode.stableKey) {
              episode.stableKey = legacyEpisodeStableKey(
                episode,
                seriesKeys.get(episode.seriesId) ?? `series:${episode.seriesId}`,
              );
            }
          });
      });

    // v4: guía XMLTV por lista (programas con ventana horaria limitada).
    this.version(4).stores({
      lists: 'id, name, activeGeneration, createdAt, updatedAt',
      groups: 'id, listId, [listId+generation], [listId+generation+kind]',
      items:
        'id, listId, stableKey, [listId+generation], [listId+generation+kind], [listId+generation+groupId], [listId+generation+kind+order], [listId+generation+groupId+order], kind, nameNorm',
      series:
        'id, listId, stableKey, [listId+generation], [listId+generation+groupId], [listId+generation+order], [listId+generation+groupId+order], nameNorm, xtreamSeriesId',
      episodes: 'id, listId, stableKey, [listId+generation], seriesId, [seriesId+season+episode]',
      overrides: 'id, listId, groupKey',
      vault: 'id',
      favorites: 'id, listId, stableKey, entityType, [listId+entityType], createdAt',
      progress: 'id, listId, stableKey, kind, seriesStableKey, updatedAt',
      history: 'id, listId, stableKey, entityType, lastWatchedAt, [listId+entityType]',
      epgPrograms:
        'id, listId, runId, [listId+channelId+start], [listId+start]',
    });
  }
}

export const db = new ButacaDatabase();
