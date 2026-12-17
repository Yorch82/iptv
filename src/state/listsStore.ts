import { create } from 'zustand';
import { cleanupOrphanGenerations } from '../data/db/catalogRepo';
import { deleteListData, getAllLists, putList } from '../data/db/listsRepo';
import { normalizeServerUrl } from '../data/sources/xtreamClient';
import { vaultService } from '../data/vault/vaultService';
import { AppError, toAppError } from '../domain/errors';
import {
  EMPTY_COUNTS,
  type ListRecord,
  type SecretUrls,
  type SecretXtream,
} from '../domain/models';
import { cleanSpaces, getDisplayHost, isHttpUrl } from '../domain/text';
import { getProxyToken } from '../services/proxyConfig';
import { startSyncJob, type SyncHandle } from '../services/sync/syncService';
import type { SyncProgress, SyncSource } from '../services/sync/types';
import { useUiStore } from './uiStore';
import { useVaultStore } from './vaultStore';

export interface SyncState {
  jobId: string;
  status: 'running' | 'success' | 'error' | 'cancelled';
  progress: SyncProgress | null;
  error: { code: string; message: string } | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface UrlListInput {
  name: string;
  url: string;
}

export interface XtreamListInput {
  name: string;
  server: string;
  username: string;
  password: string;
}

export interface FileListInput {
  name: string;
  file: File;
}

interface ListsState {
  initialized: boolean;
  lists: ListRecord[];
  activeListId: string | null;
  syncStates: Record<string, SyncState>;
  fatalError: string | null;

  init: () => Promise<void>;
  reloadLists: () => Promise<void>;
  setActiveList: (id: string | null) => void;
  createUrlList: (input: UrlListInput) => Promise<string>;
  createXtreamList: (input: XtreamListInput) => Promise<string>;
  createFileList: (input: FileListInput) => Promise<string>;
  updateUrlList: (id: string, input: UrlListInput) => Promise<void>;
  updateXtreamList: (id: string, input: XtreamListInput) => Promise<void>;
  renameList: (id: string, name: string) => Promise<void>;
  deleteList: (id: string) => Promise<void>;
  refreshList: (id: string, replacementFile?: File) => Promise<void>;
  cancelSync: (listId: string) => void;
}

const ACTIVE_LIST_STORAGE_KEY = 'butaca:activeListId';
const jobs = new Map<string, SyncHandle>();
const silentCancel = new Set<string>();

function newId(): string {
  return crypto.randomUUID();
}

function secretRefFor(listId: string): string {
  return `list:${listId}`;
}

function persistActiveId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_LIST_STORAGE_KEY, id);
  } catch {
    // Sin persistencia: la lista activa se elige de nuevo al recargar.
  }
}

function clearStoredActiveId(): void {
  try {
    window.localStorage.removeItem(ACTIVE_LIST_STORAGE_KEY);
  } catch {
    // ignorar
  }
}

function readStoredActiveId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_LIST_STORAGE_KEY);
  } catch {
    return null;
  }
}

function pickDefaultActive(lists: ListRecord[]): string | null {
  return lists.find((list) => list.activeGeneration !== null)?.id ?? lists[0]?.id ?? null;
}

function normalizeListName(name: string, fallback: string): string {
  return (cleanSpaces(name) || fallback).slice(0, 80);
}

function parseUrlSecret(ref: string): string | null {
  if (!vaultService.hasSecret(ref)) return null;
  try {
    const parsed = JSON.parse(vaultService.getSecret(ref)) as Partial<SecretUrls>;
    return typeof parsed.url === 'string' && parsed.url ? parsed.url : null;
  } catch {
    return null;
  }
}

function parseXtreamSecret(ref: string): SecretXtream | null {
  if (!vaultService.hasSecret(ref)) return null;
  try {
    const parsed = JSON.parse(vaultService.getSecret(ref)) as Partial<SecretXtream>;
    if (
      typeof parsed.server === 'string' &&
      typeof parsed.username === 'string' &&
      typeof parsed.password === 'string'
    ) {
      return { server: parsed.server, username: parsed.username, password: parsed.password };
    }
    return null;
  } catch {
    return null;
  }
}

function validateHttpUrl(url: string): string {
  const trimmed = url.trim();
  if (!isHttpUrl(trimmed)) {
    throw new AppError('UNKNOWN', 'Introduce una URL http(s) válida.');
  }
  return trimmed;
}

/** Lee la URL descifrada de una lista (requiere la caja fuerte desbloqueada). Uso interno de la UI. */
export function readUrlSecret(ref: string | null): string | null {
  return ref ? parseUrlSecret(ref) : null;
}

/** Lee las credenciales Xtream descifradas (requiere la caja fuerte desbloqueada). Uso interno de la UI. */
export function readXtreamSecret(ref: string | null): SecretXtream | null {
  return ref ? parseXtreamSecret(ref) : null;
}

export const useListsStore = create<ListsState>((set, get) => {
  const launchSync = (listId: string, source: SyncSource): void => {
    const existing = jobs.get(listId);
    if (existing) {
      silentCancel.add(listId);
      existing.cancel();
      jobs.delete(listId);
    }

    const jobId = newId();
    const generation = newId();
    const initialProgress: SyncProgress = {
      phase: 'prepare',
      percent: 0,
      message: 'Preparando actualización…',
    };

    set((state) => ({
      syncStates: {
        ...state.syncStates,
        [listId]: {
          jobId,
          status: 'running',
          progress: initialProgress,
          error: null,
          startedAt: Date.now(),
          finishedAt: null,
        },
      },
    }));

    const handle = startSyncJob(
      { jobId, listId, generation, source, proxyToken: getProxyToken() || undefined },
      {
        onProgress: (progress) => {
          set((state) => {
            const current = state.syncStates[listId];
            if (!current || current.jobId !== jobId || current.status !== 'running') return state;
            return {
              syncStates: { ...state.syncStates, [listId]: { ...current, progress } },
            };
          });
        },
      },
    );
    jobs.set(listId, handle);

    handle.promise
      .then(async (result) => {
        if (jobs.get(listId)?.jobId === jobId) jobs.delete(listId);
        let lists: ListRecord[];
        try {
          lists = await getAllLists();
        } catch {
          lists = get().lists;
        }

        set((state) => {
          let activeListId = state.activeListId;
          if (activeListId && !lists.some((list) => list.id === activeListId)) activeListId = null;
          if (!activeListId) activeListId = pickDefaultActive(lists);

          const current = state.syncStates[listId];
          if (!current || current.jobId !== jobId) return { lists, activeListId };

          return {
            lists,
            activeListId,
            syncStates: {
              ...state.syncStates,
              [listId]: {
                ...current,
                status: 'success',
                progress: { phase: 'done', percent: 100, message: 'Lista actualizada' },
                error: null,
                finishedAt: Date.now(),
              },
            },
          };
        });

        const updated = get().lists.find((list) => list.id === listId);
        const seriesCount = result.counts.series;
        const summary = `${result.counts.live.toLocaleString('es-ES')} canales · ${result.counts.movies.toLocaleString('es-ES')} películas · ${seriesCount.toLocaleString('es-ES')} ${seriesCount === 1 ? 'serie' : 'series'}`;
        useUiStore.getState().pushToast({
          kind: 'success',
          title: 'Lista actualizada',
          message: `${updated?.name ?? 'Lista'} · ${summary}`,
        });
      })
      .catch(async (error: unknown) => {
        if (jobs.get(listId)?.jobId === jobId) jobs.delete(listId);
        const appError = toAppError(error);

        if (appError.code === 'CANCELLED') {
          if (silentCancel.delete(listId)) return;
          set((state) => {
            const current = state.syncStates[listId];
            if (!current || current.jobId !== jobId) return state;
            return {
              syncStates: {
                ...state.syncStates,
                [listId]: {
                  ...current,
                  status: 'cancelled',
                  progress: null,
                  error: null,
                  finishedAt: Date.now(),
                },
              },
            };
          });
          useUiStore.getState().pushToast({
            kind: 'info',
            title: 'Actualización cancelada',
            message: 'No se aplicaron cambios al catálogo.',
          });
          return;
        }

        let lists: ListRecord[];
        try {
          lists = await getAllLists();
        } catch {
          lists = get().lists;
        }

        set((state) => {
          const current = state.syncStates[listId];
          if (!current || current.jobId !== jobId) return { lists };
          return {
            lists,
            syncStates: {
              ...state.syncStates,
              [listId]: {
                ...current,
                status: 'error',
                error: { code: appError.code, message: appError.message },
                finishedAt: Date.now(),
              },
            },
          };
        });

        useUiStore.getState().pushToast({
          kind: 'error',
          title: 'No se pudo actualizar la lista',
          message: appError.message,
        });
      });
  };

  const reloadLists = async (): Promise<void> => {
    const lists = await getAllLists();
    let activeListId = get().activeListId;
    if (activeListId && !lists.some((list) => list.id === activeListId)) activeListId = null;
    if (!activeListId) activeListId = pickDefaultActive(lists);
    if (activeListId) persistActiveId(activeListId);
    else clearStoredActiveId();
    set({ lists, activeListId });
  };

  const activateNewListIfNeeded = (newListId: string): void => {
    const previousActive = get().activeListId;
    set((state) => ({ activeListId: state.activeListId ?? newListId }));
    if (!previousActive) persistActiveId(newListId);
  };

  return {
    initialized: false,
    lists: [],
    activeListId: null,
    syncStates: {},
    fatalError: null,

    init: async () => {
      if (get().initialized) return;
      try {
        await cleanupOrphanGenerations().catch(() => undefined);
        const lists = await getAllLists();
        const stored = readStoredActiveId();
        const activeListId =
          stored && lists.some((list) => list.id === stored) ? stored : pickDefaultActive(lists);
        if (activeListId) persistActiveId(activeListId);
        else clearStoredActiveId();
        set({ lists, activeListId, initialized: true, fatalError: null });
      } catch {
        set({
          initialized: true,
          fatalError: 'No se pudo abrir el almacenamiento local del navegador. Revisa que no esté bloqueado (modo privado o cuota llena).',
        });
      }
    },

    reloadLists,

    setActiveList: (id) => {
      if (id !== null && !get().lists.some((list) => list.id === id)) return;
      set({ activeListId: id });
      if (id) persistActiveId(id);
      else clearStoredActiveId();
    },

    createUrlList: async ({ name, url }) => {
      const cleanUrl = validateHttpUrl(url);
      await useVaultStore
        .getState()
        .ensureUnlocked('La URL de la lista se guarda cifrada en la caja fuerte porque puede contener tokens de acceso.');
      const listId = newId();
      const secretRef = secretRefFor(listId);
      const now = new Date().toISOString();
      const finalName = normalizeListName(name, getDisplayHost(cleanUrl) || 'Lista M3U');

      await vaultService.putSecret(secretRef, JSON.stringify({ url: cleanUrl } satisfies SecretUrls));

      const record: ListRecord = {
        id: listId,
        name: finalName,
        sourceType: 'm3u-url',
        sourceMeta: { displayHost: getDisplayHost(cleanUrl) },
        secretRef,
        activeGeneration: null,
        counts: { ...EMPTY_COUNTS },
        createdAt: now,
        updatedAt: now,
        lastUpdated: null,
        lastError: null,
      };
      await putList(record);

      const lists = await getAllLists();
      set({ lists });
      activateNewListIfNeeded(listId);
      launchSync(listId, { type: 'm3u-url', url: cleanUrl });
      return listId;
    },

    createXtreamList: async ({ name, server, username, password }) => {
      const normalizedServer = normalizeServerUrl(server);
      const cleanUsername = username.trim();
      if (!cleanUsername) throw new AppError('UNKNOWN', 'Introduce el usuario de Xtream Codes.');
      if (!password) throw new AppError('UNKNOWN', 'Introduce la contraseña de Xtream Codes.');

      await useVaultStore
        .getState()
        .ensureUnlocked('Las credenciales Xtream Codes se guardan cifradas en la caja fuerte.');

      const listId = newId();
      const secretRef = secretRefFor(listId);
      const now = new Date().toISOString();
      const secret: SecretXtream = {
        server: normalizedServer,
        username: cleanUsername,
        password,
      };
      await vaultService.putSecret(secretRef, JSON.stringify(secret));

      const record: ListRecord = {
        id: listId,
        name: normalizeListName(name, getDisplayHost(normalizedServer) || 'Xtream Codes'),
        sourceType: 'xtream',
        sourceMeta: { displayHost: getDisplayHost(normalizedServer) },
        secretRef,
        activeGeneration: null,
        counts: { ...EMPTY_COUNTS },
        createdAt: now,
        updatedAt: now,
        lastUpdated: null,
        lastError: null,
      };
      await putList(record);

      const lists = await getAllLists();
      set({ lists });
      activateNewListIfNeeded(listId);
      launchSync(listId, { type: 'xtream', ...secret });
      return listId;
    },

    createFileList: async ({ name, file }) => {
      const listId = newId();
      const now = new Date().toISOString();
      const record: ListRecord = {
        id: listId,
        name: normalizeListName(name, file.name || 'Lista local'),
        sourceType: 'm3u-file',
        sourceMeta: { fileName: file.name, fileSize: file.size },
        secretRef: null,
        activeGeneration: null,
        counts: { ...EMPTY_COUNTS },
        createdAt: now,
        updatedAt: now,
        lastUpdated: null,
        lastError: null,
      };
      await putList(record);

      const lists = await getAllLists();
      set({ lists });
      activateNewListIfNeeded(listId);
      launchSync(listId, { type: 'm3u-file', file });
      return listId;
    },

    updateUrlList: async (id, { name, url }) => {
      const cleanUrl = validateHttpUrl(url);
      const list = get().lists.find((item) => item.id === id);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');

      await useVaultStore
        .getState()
        .ensureUnlocked('Desbloquea la caja fuerte para editar la URL de esta lista.');

      const previousUrl = list.secretRef ? parseUrlSecret(list.secretRef) : null;
      const secretRef = list.secretRef ?? secretRefFor(id);
      await vaultService.putSecret(secretRef, JSON.stringify({ url: cleanUrl } satisfies SecretUrls));

      const updated: ListRecord = {
        ...list,
        name: normalizeListName(name, getDisplayHost(cleanUrl) || list.name),
        sourceMeta: { displayHost: getDisplayHost(cleanUrl) },
        secretRef,
        updatedAt: new Date().toISOString(),
      };
      await putList(updated);
      await reloadLists();

      if (previousUrl !== cleanUrl) {
        launchSync(id, { type: 'm3u-url', url: cleanUrl });
      }
    },

    updateXtreamList: async (id, { name, server, username, password }) => {
      const normalizedServer = normalizeServerUrl(server);
      const cleanUsername = username.trim();
      if (!cleanUsername) throw new AppError('UNKNOWN', 'Introduce el usuario de Xtream Codes.');
      if (!password) throw new AppError('UNKNOWN', 'Introduce la contraseña de Xtream Codes.');

      const list = get().lists.find((item) => item.id === id);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');

      await useVaultStore
        .getState()
        .ensureUnlocked('Desbloquea la caja fuerte para editar las credenciales Xtream.');

      const previous = list.secretRef ? parseXtreamSecret(list.secretRef) : null;
      const nextSecret: SecretXtream = { server: normalizedServer, username: cleanUsername, password };
      const secretRef = list.secretRef ?? secretRefFor(id);
      await vaultService.putSecret(secretRef, JSON.stringify(nextSecret));

      const updated: ListRecord = {
        ...list,
        name: normalizeListName(name, getDisplayHost(normalizedServer) || list.name),
        sourceMeta: { displayHost: getDisplayHost(normalizedServer) },
        secretRef,
        updatedAt: new Date().toISOString(),
      };
      await putList(updated);
      await reloadLists();

      const changed =
        !previous ||
        previous.server !== nextSecret.server ||
        previous.username !== nextSecret.username ||
        previous.password !== nextSecret.password;
      if (changed) {
        launchSync(id, { type: 'xtream', ...nextSecret });
      }
    },

    renameList: async (id, name) => {
      const list = get().lists.find((item) => item.id === id);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');
      const cleanName = cleanSpaces(name).slice(0, 80);
      if (!cleanName) throw new AppError('UNKNOWN', 'El nombre de la lista no puede estar vacío.');
      await putList({ ...list, name: cleanName, updatedAt: new Date().toISOString() });
      await reloadLists();
    },

    deleteList: async (id) => {
      const list = get().lists.find((item) => item.id === id);
      if (!list) return;

      const handle = jobs.get(id);
      if (handle) {
        silentCancel.add(id);
        handle.cancel();
        jobs.delete(id);
      }

      await deleteListData(id);
      if (list.secretRef) {
        try {
          await vaultService.deleteSecret(list.secretRef);
        } catch {
          // Si la caja fuerte está bloqueada, el secreto queda huérfano y no bloquea el borrado.
        }
      }

      const remaining = await getAllLists();
      let activeListId = get().activeListId;
      if (!activeListId || activeListId === id || !remaining.some((item) => item.id === activeListId)) {
        activeListId = pickDefaultActive(remaining);
      }
      if (activeListId) persistActiveId(activeListId);
      else clearStoredActiveId();

      set((state) => {
        const syncStates = { ...state.syncStates };
        delete syncStates[id];
        return { lists: remaining, activeListId, syncStates };
      });

      useUiStore.getState().pushToast({
        kind: 'info',
        title: 'Lista eliminada',
        message: `«${list.name}» y su catálogo local se borraron de este dispositivo.`,
      });
    },

    refreshList: async (id, replacementFile) => {
      const list = get().lists.find((item) => item.id === id);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');

      if (list.sourceType === 'm3u-file') {
        if (!replacementFile) {
          throw new AppError('UNKNOWN', 'Selecciona de nuevo el archivo M3U para actualizar la lista.');
        }
        await putList({
          ...list,
          sourceMeta: { fileName: replacementFile.name, fileSize: replacementFile.size },
          updatedAt: new Date().toISOString(),
        });
        await reloadLists();
        launchSync(id, { type: 'm3u-file', file: replacementFile });
        return;
      }

      await useVaultStore
        .getState()
        .ensureUnlocked('Desbloquea la caja fuerte para actualizar esta lista.');
      if (!list.secretRef) {
        throw new AppError('UNKNOWN', 'Esta lista no tiene credenciales guardadas. Edítala para volver a introducirlas.');
      }

      if (list.sourceType === 'm3u-url') {
        const url = parseUrlSecret(list.secretRef);
        if (!url) {
          throw new AppError('UNKNOWN', 'No se pudo leer la URL guardada. Edita la lista para volver a introducirla.');
        }
        launchSync(id, { type: 'm3u-url', url });
        return;
      }

      const secret = parseXtreamSecret(list.secretRef);
      if (!secret) {
        throw new AppError('UNKNOWN', 'No se pudieron leer las credenciales Xtream. Edita la lista para volver a introducirlas.');
      }
      launchSync(id, { type: 'xtream', ...secret });
    },

    cancelSync: (listId) => {
      const handle = jobs.get(listId);
      if (handle) handle.cancel();
    },
  };
});
