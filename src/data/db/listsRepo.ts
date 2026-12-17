import type { ListRecord } from '../../domain/models';
import { db } from './database';

export async function getAllLists(): Promise<ListRecord[]> {
  const lists = await db.lists.toArray();
  return lists.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getList(id: string): Promise<ListRecord | undefined> {
  return db.lists.get(id);
}

export async function putList(list: ListRecord): Promise<void> {
  await db.lists.put(list);
}

/** Actualiza campos concretos de una lista si aún existe. */
export async function patchList(id: string, patch: Partial<ListRecord>): Promise<void> {
  await db.lists.update(id, patch);
}

/** Borra la lista junto con todo su catálogo (todas las generaciones), EPG y overrides. */
export async function deleteListData(listId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.lists, db.groups, db.items, db.series, db.episodes, db.overrides, db.epgPrograms],
    async () => {
      await db.lists.delete(listId);
      await db.groups.where('listId').equals(listId).delete();
      await db.items.where('listId').equals(listId).delete();
      await db.series.where('listId').equals(listId).delete();
      await db.episodes.where('listId').equals(listId).delete();
      await db.overrides.where('listId').equals(listId).delete();
      await db.epgPrograms.where('listId').equals(listId).delete();
    },
  );
}
