import { create } from 'zustand';
import { isVaultCancelled, toAppError } from '../domain/errors';
import { newUuid } from '../domain/ids';
import type { ListRecord } from '../domain/models';
import { resolveEpgSource } from '../services/epg/epgSource';
import { startEpgJob, type EpgHandle } from '../services/epg/epgService';
import type { EpgProgress } from '../services/epg/types';
import { getProxyToken } from '../services/proxyConfig';
import { useListsStore } from './listsStore';
import { useUiStore } from './uiStore';
import { useVaultStore } from './vaultStore';

export interface EpgJobState {
  jobId: string;
  status: 'running' | 'success' | 'error' | 'cancelled';
  progress: EpgProgress | null;
  error: { code: string; message: string } | null;
  startedAt: number;
  finishedAt: number | null;
}

interface EpgStoreState {
  states: Record<string, EpgJobState>;
  /** Se incrementa cuando termina una descarga de guía para que las vistas refresquen «ahora/siguiente». */
  revision: number;
  refreshEpg: (listId: string, options?: { auto?: boolean }) => Promise<void>;
  cancelEpg: (listId: string) => void;
}

const jobs = new Map<string, EpgHandle>();
const silentCancel = new Set<string>();

function newId(): string {
  return newUuid();
}

export const useEpgStore = create<EpgStoreState>((set, get) => {
  const pushError = (auto: boolean, message: string): void => {
    if (auto) return;
    useUiStore.getState().pushToast({ kind: 'error', title: 'No se pudo actualizar la guía', message });
  };

  const refreshEpg = async (listId: string, options?: { auto?: boolean }): Promise<void> => {
    const auto = options?.auto ?? false;
    const findList = (): ListRecord | undefined =>
      useListsStore.getState().lists.find((item) => item.id === listId);

    let list = findList();
    if (!list || !list.activeGeneration) return;

    // Si ya había una descarga en curso para esta lista, se cancela en silencio.
    const existing = jobs.get(listId);
    if (existing) {
      silentCancel.add(listId);
      existing.cancel();
      jobs.delete(listId);
    }

    let source = null;
    try {
      source = resolveEpgSource(list);
    } catch (error) {
      const appError = toAppError(error);
      if (appError.code !== 'VAULT_LOCKED') {
        pushError(auto, appError.message);
        return;
      }
      try {
        await useVaultStore
          .getState()
          .ensureUnlocked('Desbloquea la caja fuerte para actualizar la guía XMLTV.');
      } catch (unlockError) {
        if (!auto && !isVaultCancelled(unlockError)) pushError(false, toAppError(unlockError).message);
        return;
      }
      list = findList();
      if (!list) return;
      try {
        source = resolveEpgSource(list);
      } catch (retryError) {
        pushError(auto, toAppError(retryError).message);
        return;
      }
    }

    if (!source) {
      if (!auto) {
        useUiStore.getState().pushToast({
          kind: 'info',
          title: 'Sin guía XMLTV',
          message:
            'Esta lista no tiene guía configurada. Añade una URL al editar la lista o incluye x-tvg-url en tu M3U.',
        });
      }
      return;
    }

    const jobId = newId();
    const initial: EpgJobState = {
      jobId,
      status: 'running',
      progress: { phase: 'prepare', percent: 0, message: 'Preparando guía XMLTV…' },
      error: null,
      startedAt: Date.now(),
      finishedAt: null,
    };
    set((state) => ({ states: { ...state.states, [listId]: initial } }));

    const handle = startEpgJob(
      {
        jobId,
        runId: jobId,
        listId,
        url: source.url,
        sourceHost: source.host,
        proxyToken: getProxyToken() || undefined,
      },
      {
        onProgress: (progress) => {
          set((state) => {
            const current = state.states[listId];
            if (!current || current.jobId !== jobId || current.status !== 'running') return state;
            return { states: { ...state.states, [listId]: { ...current, progress } } };
          });
        },
      },
    );
    jobs.set(listId, handle);

    handle.promise
      .then(async (result) => {
        if (jobs.get(listId)?.jobId === jobId) jobs.delete(listId);
        set((state) => {
          const current = state.states[listId];
          if (!current || current.jobId !== jobId) return state;
          return {
            states: {
              ...state.states,
              [listId]: {
                ...current,
                status: 'success',
                progress: { phase: 'done', percent: 100, message: 'Guía actualizada' },
                error: null,
                finishedAt: Date.now(),
              },
            },
            revision: state.revision + 1,
          };
        });
        try {
          await useListsStore.getState().reloadLists();
        } catch {
          // La lista se refrescará en la próxima apertura.
        }
        const listName = findList()?.name ?? 'Lista';
        useUiStore.getState().pushToast({
          kind: 'success',
          title: 'Guía XMLTV actualizada',
          message: `${listName} · ${result.channelCount} ${result.channelCount === 1 ? 'canal' : 'canales'} · ${result.programCount.toLocaleString('es-ES')} programas`,
        });
      })
      .catch(async (error: unknown) => {
        if (jobs.get(listId)?.jobId === jobId) jobs.delete(listId);
        const appError = toAppError(error);

        if (appError.code === 'CANCELLED') {
          if (silentCancel.delete(listId)) return;
          set((state) => {
            const current = state.states[listId];
            if (!current || current.jobId !== jobId) return state;
            return {
              states: {
                ...state.states,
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
            title: 'Actualización de guía cancelada',
            message: 'Se conserva la guía anterior.',
          });
          return;
        }

        set((state) => {
          const current = state.states[listId];
          if (!current || current.jobId !== jobId) return state;
          return {
            states: {
              ...state.states,
              [listId]: {
                ...current,
                status: 'error',
                progress: null,
                error: { code: appError.code, message: appError.message },
                finishedAt: Date.now(),
              },
            },
          };
        });
        try {
          await useListsStore.getState().reloadLists();
        } catch {
          // El error ya se muestra en el toast.
        }
        useUiStore.getState().pushToast({
          kind: 'error',
          title: 'No se pudo actualizar la guía XMLTV',
          message: appError.message,
        });
      });
  };

  return {
    states: {},
    revision: 0,
    refreshEpg,
    cancelEpg: (listId) => {
      const handle = jobs.get(listId);
      if (handle) handle.cancel();
    },
  };
});
