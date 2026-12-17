import { db } from '../../data/db/database';
import type {
  FavoriteRecord,
  HistoryRecord,
  ListRecord,
  ProgressRecord,
} from '../../domain/models';

const HISTORY_LIMIT = 100;

/** Identificador común para favoritos/progreso/historial: lista + clave estable de contenido. */
export function libraryRecordId(listId: string, stableKey: string): string {
  return `${listId}|${stableKey}`;
}

// -----------------------------------------------------------------------------
// Favoritos
// -----------------------------------------------------------------------------

export interface FavoriteInput {
  stableKey: string;
  entityType: 'channel' | 'movie' | 'series';
  name: string;
  poster: string;
  groupName: string;
}

export async function isFavorite(listId: string, stableKey: string): Promise<boolean> {
  const record = await db.favorites.get(libraryRecordId(listId, stableKey));
  return record !== undefined;
}

export async function getFavoriteKeys(listId: string): Promise<Set<string>> {
  const rows = await db.favorites.where('listId').equals(listId).toArray();
  return new Set(rows.map((row) => row.stableKey));
}

/** Añade o quita un favorito. Devuelve true si queda añadido. */
export async function toggleFavorite(
  list: Pick<ListRecord, 'id' | 'name'>,
  input: FavoriteInput,
): Promise<boolean> {
  const id = libraryRecordId(list.id, input.stableKey);
  const existing = await db.favorites.get(id);
  if (existing) {
    await db.favorites.delete(id);
    return false;
  }
  const record: FavoriteRecord = {
    id,
    listId: list.id,
    listName: list.name,
    stableKey: input.stableKey,
    entityType: input.entityType,
    name: input.name,
    poster: input.poster || '',
    groupName: input.groupName || '',
    createdAt: new Date().toISOString(),
  };
  await db.favorites.put(record);
  return true;
}

export async function removeFavorite(listId: string, stableKey: string): Promise<void> {
  await db.favorites.delete(libraryRecordId(listId, stableKey));
}

// -----------------------------------------------------------------------------
// Continuar viendo (posición guardada)
// -----------------------------------------------------------------------------

export async function getProgress(
  listId: string,
  stableKey: string,
): Promise<ProgressRecord | undefined> {
  return db.progress.get(libraryRecordId(listId, stableKey));
}

export async function saveProgress(record: ProgressRecord): Promise<void> {
  if (!record.stableKey || !Number.isFinite(record.positionSec) || !Number.isFinite(record.durationSec)) {
    return;
  }
  if (record.durationSec <= 0) return;
  await db.progress.put(record);
}

export async function deleteProgress(listId: string, stableKey: string): Promise<void> {
  await db.progress.delete(libraryRecordId(listId, stableKey));
}

// -----------------------------------------------------------------------------
// Historial reciente
// -----------------------------------------------------------------------------

export type HistoryInput = Omit<HistoryRecord, 'id' | 'playCount' | 'lastWatchedAt'> & {
  lastWatchedAt?: string;
};

/** Registra una reproducción: crea o actualiza la entrada y la sube al principio del historial. */
export async function recordHistory(input: HistoryInput): Promise<void> {
  const id = libraryRecordId(input.listId, input.stableKey);
  const existing = await db.history.get(id);
  const record: HistoryRecord = {
    ...input,
    id,
    lastWatchedAt: input.lastWatchedAt ?? new Date().toISOString(),
    playCount: (existing?.playCount ?? 0) + 1,
  };
  await db.history.put(record);

  const entries = await db.history.where('listId').equals(input.listId).toArray();
  if (entries.length > HISTORY_LIMIT) {
    entries.sort((a, b) => b.lastWatchedAt.localeCompare(a.lastWatchedAt));
    await db.history.bulkDelete(entries.slice(HISTORY_LIMIT).map((entry) => entry.id));
  }
}

export async function deleteHistory(listId: string, stableKey: string): Promise<void> {
  await db.history.delete(libraryRecordId(listId, stableKey));
}

export async function clearHistory(listId: string): Promise<void> {
  await db.history.where('listId').equals(listId).delete();
}
