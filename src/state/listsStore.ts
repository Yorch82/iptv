import { create } from 'zustand';
import { cleanupOrphanGenerations } from '../data/db/catalogRepo';
import { clearEpgData } from '../data/db/epgRepo';
import { deleteListData, getAllLists, getList, patchList, putList } from '../data/db/listsRepo';
import { normalizeServerUrl } from '../data/sources/xtreamClient';
import { vaultService } from '../data/vault/vaultService';
import { AppError, toAppError } from '../domain/errors';
import { newUuid } from '../domain/ids';
import {
  EMPTY_COUNTS,
  type ListRecord,
  type SecretUrls,
  type SecretXtream,
  type SourceMeta,
} from '../domain/models';
import { cleanSpaces, getDisplayHost, isHttpUrl } from '../domain/text';
import { cleanEpgUrlInput, epgOrigin } from '../services/epg/epgSource';
import { getProxyToken } from '../services/proxyConfig';
import { startSyncJob, type SyncHandle } from '../services/sync/syncService';
import type { SyncProgress, SyncSource } from '../services/sync/types';
import { useEpgStore } from './epgStore';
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
  /** `undefined` conserva la guía actual al editar; cadena vacía la quita. */
  epgUrl?: string;
}

export interface XtreamListInput {
  name: string;
  server: string;
  username: string;
  password: string;
  /** `undefined` conserva la guía actual; cadena vacía vuelve a la guía automática de Xtream. */
  epgUrl?: string;
}

export interface FileListInput {
  name: string;
  file: File;
  epgUrl?: string;
}

export interface FileListUpdateInput {
  name: string;
  epgUrl?: string;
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
  updateFileList: (id: string, input: FileListUpdateInput) => Promise<void>;
  renameList: (id: string, name: string) => Promise<void>;
  deleteList: (id: string) => Promise<void>;
  refreshList: (id: string, replacementFile?: File) => Promise<void>;
  cancelSync: (listId: string) => void;
}

const ACTIVE_LIST_STORAGE_KEY = 'butaca:activeListId';
const jobs = new Map<string, SyncHandle>();
const silentCancel = new Set<string>();

function newId(): string {
  return newUuid();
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

function readSecretJson(ref: string | null): Record<string, unknown> | null {
  if (!ref || !vaultService.hasSecret(ref)) return null;
  try {
    const parsed = JSON.parse(vaultService.getSecret(ref)) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Lee la URL de guía XMLTV guardada en la caja fuerte (requiere la caja fuerte desbloqueada). */
export function readEpgSecret(ref: string | null): string | null {
  const parsed = readSecretJson(ref);
  return parsed && typeof parsed.epgUrl === 'string' ? parsed.epgUrl : null;
}

/** Construye `sourceMeta` con la información visible de la guía manual (sin la URL). */
function withManualEpgSource(meta: SourceMeta, epgUrl: string | null): SourceMeta {
  const next: SourceMeta = { ...meta };
  delete next.epgUrlSource;
  delete next.epgSourceHost;
  if (epgUrl) {
    next.epgUrlSource = 'manual';
    next.epgSourceHost = getDisplayHost(epgUrl) || undefined;
  }
  return next;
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

    /**
     * Guarda en la caja fuerte la URL de guía detectada en la cabecera `#EXTM3U` (si no hay
     * una URL manual configurada) y limpia la guía si la nueva lista ya no la incluye.
     */
    const persistDiscoveredEpg = async (listId: string, discoveredUrl: string | null): Promise<void> => {
      try {
        const list = await getList(listId);
        if (!list || list.sourceType === 'xtream') return;
        if (list.sourceMeta.epgUrlSource === 'manual') return;
        if (!vaultService.isUnlocked()) return;
        const clean = discoveredUrl && isHttpUrl(discoveredUrl) ? discoveredUrl.trim() : null;
        const secret = readSecretJson(list.secretRef) ?? {};
        const previousUrl = typeof secret.epgUrl === 'string' ? secret.epgUrl : null;
        const wasHeader = list.sourceMeta.epgUrlSource === 'header';
        if (clean === previousUrl && (clean ? wasHeader : !wasHeader)) return;

        let secretRef = list.secretRef;
        if (clean) {
          secretRef = secretRef ?? secretRefFor(listId);
          await vaultService.putSecret(secretRef, JSON.stringify({ ...secret, epgUrl: clean }));
        } else if (secretRef && secret.epgUrl !== undefined) {
          const rest = { ...secret };
          delete rest.epgUrl;
          if (Object.keys(rest).length > 0) {
            await vaultService.putSecret(secretRef, JSON.stringify(rest));
          } else {
            await vaultService.deleteSecret(secretRef);
            if (list.sourceType === 'm3u-file') secretRef = null;
          }
        }

        const sourceMeta: SourceMeta = { ...list.sourceMeta };
        delete sourceMeta.epgUrlSource;
        delete sourceMeta.epgSourceHost;
        if (clean) {
          sourceMeta.epgUrlSource = 'header';
          sourceMeta.epgSourceHost = getDisplayHost(clean) || undefined;
        }
        await patchList(listId, { sourceMeta, secretRef });
        if (!clean) await clearEpgData(listId);
      } catch {
        // La guía es opcional: un fallo al guardar su URL nunca invalida la actualización de la lista.
      }
    };

    handle.promise
      .then(async (result) => {
        if (jobs.get(listId)?.jobId === jobId) jobs.delete(listId);
        await persistDiscoveredEpg(listId, result.discoveredEpgUrl ?? null);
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

        // Descarga automática de la guía XMLTV si la lista tiene una fuente disponible.
        if (updated && epgOrigin(updated) && updated.counts.live > 0) {
          void useEpgStore.getState().refreshEpg(listId, { auto: true }).catch(() => undefined);
        }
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

    createUrlList: async ({ name, url, epgUrl }) => {
      const cleanUrl = validateHttpUrl(url);
      const cleanEpg = cleanEpgUrlInput(epgUrl);
      await useVaultStore
        .getState()
        .ensureUnlocked('La URL de la lista se guarda cifrada en la caja fuerte porque puede contener tokens de acceso.');
      const listId = newId();
      const secretRef = secretRefFor(listId);
      const now = new Date().toISOString();
      const finalName = normalizeListName(name, getDisplayHost(cleanUrl) || 'Lista M3U');

      const secret: SecretUrls = { url: cleanUrl, ...(cleanEpg ? { epgUrl: cleanEpg } : {}) };
      await vaultService.putSecret(secretRef, JSON.stringify(secret));

      const record: ListRecord = {
        id: listId,
        name: finalName,
        sourceType: 'm3u-url',
        sourceMeta: withManualEpgSource({ displayHost: getDisplayHost(cleanUrl) }, cleanEpg),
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

    createXtreamList: async ({ name, server, username, password, epgUrl }) => {
      const normalizedServer = normalizeServerUrl(server);
      const cleanUsername = username.trim();
      if (!cleanUsername) throw new AppError('UNKNOWN', 'Introduce el usuario de Xtream Codes.');
      if (!password) throw new AppError('UNKNOWN', 'Introduce la contraseña de Xtream Codes.');
      const cleanEpg = cleanEpgUrlInput(epgUrl);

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
        ...(cleanEpg ? { epgUrl: cleanEpg } : {}),
      };
      await vaultService.putSecret(secretRef, JSON.stringify(secret));

      const record: ListRecord = {
        id: listId,
        name: normalizeListName(name, getDisplayHost(normalizedServer) || 'Xtream Codes'),
        sourceType: 'xtream',
        sourceMeta: withManualEpgSource({ displayHost: getDisplayHost(normalizedServer) }, cleanEpg),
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

    createFileList: async ({ name, file, epgUrl }) => {
      const listId = newId();
      const now = new Date().toISOString();
      const cleanEpg = cleanEpgUrlInput(epgUrl);
      let secretRef: string | null = null;
      if (cleanEpg) {
        await useVaultStore
          .getState()
          .ensureUnlocked('La URL de la guía XMLTV se guarda cifrada porque puede contener tokens.');
        secretRef = secretRefFor(listId);
        await vaultService.putSecret(secretRef, JSON.stringify({ epgUrl: cleanEpg }));
      }
      const record: ListRecord = {
        id: listId,
        name: normalizeListName(name, file.name || 'Lista local'),
        sourceType: 'm3u-file',
        sourceMeta: withManualEpgSource({ fileName: file.name, fileSize: file.size }, cleanEpg),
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
      launchSync(listId, { type: 'm3u-file', file });
      return listId;
    },

    updateUrlList: async (id, { name, url, epgUrl }) => {
      const cleanUrl = validateHttpUrl(url);
      const list = get().lists.find((item) => item.id === id);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');

      await useVaultStore
        .getState()
        .ensureUnlocked('Desbloquea la caja fuerte para editar la URL de esta lista.');

      const previousSecret = readSecretJson(list.secretRef);
      const previousUrl = typeof previousSecret?.url === 'string' ? previousSecret.url : null;
      const previousEpg = typeof previousSecret?.epgUrl === 'string' ? previousSecret.epgUrl : null;
      const previousEpgSource = list.sourceMeta.epgUrlSource;

      // `epgUrl === undefined` conserva la guía detectada/manual existente.
      let nextEpg: string | null;
      let nextEpgSource: 'header' | 'manual' | undefined;
      if (epgUrl === undefined) {
        nextEpg = previousEpg;
        nextEpgSource = previousEpgSource;
      } else {
        nextEpg = cleanEpgUrlInput(epgUrl);
        nextEpgSource = nextEpg ? 'manual' : undefined;
      }

      const secretRef = list.secretRef ?? secretRefFor(id);
      const nextSecret: SecretUrls = { url: cleanUrl, ...(nextEpg ? { epgUrl: nextEpg } : {}) };
      await vaultService.putSecret(secretRef, JSON.stringify(nextSecret));

      const sourceMeta: SourceMeta = { displayHost: getDisplayHost(cleanUrl) };
      if (nextEpg) {
        sourceMeta.epgUrlSource = nextEpgSource;
        sourceMeta.epgSourceHost = getDisplayHost(nextEpg) || undefined;
      }

      const updated: ListRecord = {
        ...list,
        name: normalizeListName(name, getDisplayHost(cleanUrl) || list.name),
        sourceMeta,
        secretRef,
        updatedAt: new Date().toISOString(),
      };
      await putList(updated);
      await reloadLists();

      if (previousUrl !== cleanUrl) {
        if (!nextEpg) await clearEpgData(id);
        launchSync(id, { type: 'm3u-url', url: cleanUrl });
        return;
      }
      const epgChanged = previousEpg !== nextEpg || previousEpgSource !== nextEpgSource;
      if (epgChanged) {
        if (nextEpg) {
          void useEpgStore.getState().refreshEpg(id, { auto: true }).catch(() => undefined);
        } else {
          await clearEpgData(id);
          await reloadLists();
        }
      }
    },

    updateXtreamList: async (id, { name, server, username, password, epgUrl }) => {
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
      const previousSecret = readSecretJson(list.secretRef);
      const previousEpg = typeof previousSecret?.epgUrl === 'string' ? previousSecret.epgUrl : null;
      const previousEpgSource = list.sourceMeta.epgUrlSource;

      let nextEpg: string | null;
      let nextEpgSource: 'manual' | undefined;
      if (epgUrl === undefined) {
        nextEpg = previousEpg;
        nextEpgSource = previousEpgSource === 'manual' && previousEpg ? 'manual' : undefined;
      } else {
        nextEpg = cleanEpgUrlInput(epgUrl);
        nextEpgSource = nextEpg ? 'manual' : undefined;
      }

      const nextSecret: SecretXtream = {
        server: normalizedServer,
        username: cleanUsername,
        password,
        ...(nextEpg ? { epgUrl: nextEpg } : {}),
      };
      const secretRef = list.secretRef ?? secretRefFor(id);
      await vaultService.putSecret(secretRef, JSON.stringify(nextSecret));

      const sourceMeta: SourceMeta = { displayHost: getDisplayHost(normalizedServer) };
      if (nextEpg && nextEpgSource === 'manual') {
        sourceMeta.epgUrlSource = 'manual';
        sourceMeta.epgSourceHost = getDisplayHost(nextEpg) || undefined;
      }

      const updated: ListRecord = {
        ...list,
        name: normalizeListName(name, getDisplayHost(normalizedServer) || list.name),
        sourceMeta,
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
        return;
      }
      const epgChanged = previousEpg !== nextEpg || previousEpgSource !== nextEpgSource;
      if (epgChanged) {
        // Tanto una URL manual nueva como volver a la guía automática de Xtream requieren refresco.
        void useEpgStore.getState().refreshEpg(id, { auto: true }).catch(() => undefined);
      }
    },

    updateFileList: async (id, { name, epgUrl }) => {
      const list = get().lists.find((item) => item.id === id);
      if (!list) throw new AppError('UNKNOWN', 'La lista ya no existe.');
      const cleanName = cleanSpaces(name).slice(0, 80);
      if (!cleanName) throw new AppError('UNKNOWN', 'El nombre de la lista no puede estar vacío.');
      const nowIso = new Date().toISOString();

      if (epgUrl === undefined) {
        await putList({ ...list, name: cleanName, updatedAt: nowIso });
        await reloadLists();
        return;
      }

      const cleanEpg = cleanEpgUrlInput(epgUrl);
      if (cleanEpg) {
        await useVaultStore
          .getState()
          .ensureUnlocked('La URL de la guía XMLTV se guarda cifrada porque puede contener tokens.');
        const secretRef = list.secretRef ?? secretRefFor(id);
        await vaultService.putSecret(secretRef, JSON.stringify({ epgUrl: cleanEpg }));
        const sourceMeta: SourceMeta = {
          ...list.sourceMeta,
          epgUrlSource: 'manual',
          epgSourceHost: getDisplayHost(cleanEpg) || undefined,
        };
        await putList({ ...list, name: cleanName, secretRef, sourceMeta, updatedAt: nowIso });
        await reloadLists();
        void useEpgStore.getState().refreshEpg(id, { auto: true }).catch(() => undefined);
        return;
      }

      // Quitar la guía configurada en una lista local.
      if (list.secretRef) {
        await useVaultStore
          .getState()
          .ensureUnlocked('Desbloquea la caja fuerte para quitar la guía XMLTV.');
        await vaultService.deleteSecret(list.secretRef);
      }
      const sourceMeta: SourceMeta = { ...list.sourceMeta };
      delete sourceMeta.epgUrlSource;
      delete sourceMeta.epgSourceHost;
      await putList({ ...list, name: cleanName, secretRef: null, sourceMeta, updatedAt: nowIso });
      await clearEpgData(id);
      await reloadLists();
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
