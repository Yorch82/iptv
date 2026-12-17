import Dexie from 'dexie';
import { db } from './database';

const DATA_TABLES = ['groups', 'items', 'series', 'episodes'] as const;

/** Borra todos los datos de una generación concreta (grupos, elementos, series y episodios). */
export async function deleteGeneration(listId: string, generation: string): Promise<void> {
  await db.transaction('rw', [db.groups, db.items, db.series, db.episodes], async () => {
    const key = [listId, generation];
    await db.groups.where('[listId+generation]').equals(key).delete();
    await db.items.where('[listId+generation]').equals(key).delete();
    await db.series.where('[listId+generation]').equals(key).delete();
    await db.episodes.where('[listId+generation]').equals(key).delete();
  });
}

/**
 * Borra todas las generaciones de una lista excepto la indicada.
 * Si keepGeneration es null, borra todas (lista sin catálogo activo).
 */
export async function deleteOtherGenerations(listId: string, keepGeneration: string | null): Promise<void> {
  for (const tableName of DATA_TABLES) {
    const table = db.table(tableName);
    const keys = (await table
      .where('[listId+generation]')
      .between([listId, Dexie.minKey], [listId, Dexie.maxKey])
      .uniqueKeys()) as unknown as Array<[string, string]>;

    for (const key of keys) {
      const generation = key[1];
      if (generation === keepGeneration) continue;
      await table.where('[listId+generation]').equals([listId, generation]).delete();
    }
  }
}

/** Elimina generaciones huérfanas que hayan quedado de sincronizaciones interrumpidas. */
export async function cleanupOrphanGenerations(): Promise<void> {
  const lists = await db.lists.toArray();
  for (const list of lists) {
    await deleteOtherGenerations(list.id, list.activeGeneration);
  }
}

/**
 * Limpia generaciones huérfanas de una lista concreta antes de empezar una sincronización.
 * Conserva la generación activa y la nueva que se está construyendo.
 */
export async function cleanupGenerationsExcept(
  listId: string,
  keepGenerations: Array<string | null>,
): Promise<void> {
  const keep = new Set(keepGenerations.filter((g): g is string => Boolean(g)));
  for (const tableName of DATA_TABLES) {
    const table = db.table(tableName);
    const keys = (await table
      .where('[listId+generation]')
      .between([listId, Dexie.minKey], [listId, Dexie.maxKey])
      .uniqueKeys()) as unknown as Array<[string, string]>;

    for (const key of keys) {
      const generation = key[1];
      if (keep.has(generation)) continue;
      await table.where('[listId+generation]').equals([listId, generation]).delete();
    }
  }
}
