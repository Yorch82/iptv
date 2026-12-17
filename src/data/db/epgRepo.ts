import { db } from './database';

/** Elimina los programas EPG y los metadatos de guía de una lista. */
export async function clearEpgData(listId: string): Promise<void> {
  await db.transaction('rw', [db.epgPrograms, db.lists], async () => {
    await db.epgPrograms.where('listId').equals(listId).delete();
    await db.lists
      .where('id')
      .equals(listId)
      .modify((list) => {
        delete list.epg;
      });
  });
}
