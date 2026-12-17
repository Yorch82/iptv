import { create } from 'zustand';
import { vaultService } from '../data/vault/vaultService';
import { AppError, getErrorMessage } from '../domain/errors';

type VaultMode = 'setup' | 'unlock';

interface VaultRequest {
  mode: VaultMode;
  reason?: string;
  resolve: () => void;
  reject: (error: AppError) => void;
}

interface VaultState {
  /** null mientras se comprueba; false si aún no existe caja fuerte; true si ya está creada. */
  initialized: boolean | null;
  unlocked: boolean;
  request: VaultRequest | null;
  busy: boolean;
  modalError: string | null;
  init: () => Promise<void>;
  /** Abre el modal de creación/desbloqueo si hace falta y resuelve cuando la caja fuerte está lista. */
  ensureUnlocked: (reason?: string) => Promise<void>;
  setup: (password: string) => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  lock: () => void;
  closeRequest: () => void;
  clearModalError: () => void;
}

export const useVaultStore = create<VaultState>((set, get) => ({
  initialized: null,
  unlocked: false,
  request: null,
  busy: false,
  modalError: null,

  init: async () => {
    try {
      const initialized = await vaultService.isInitialized();
      set({ initialized, unlocked: vaultService.isUnlocked() });
    } catch {
      set({ initialized: false, unlocked: false });
    }
  },

  ensureUnlocked: async (reason) => {
    if (vaultService.isUnlocked()) {
      set({ unlocked: true });
      return;
    }

    let initialized = get().initialized;
    try {
      initialized = await vaultService.isInitialized();
    } catch {
      initialized = false;
    }
    set({ initialized, unlocked: false });

    if (initialized && vaultService.isUnlocked()) {
      set({ unlocked: true });
      return;
    }

    // Si ya había una solicitud pendiente, se cancela para no dejar promesas colgadas.
    const previous = get().request;
    if (previous) previous.reject(new AppError('VAULT_CANCELLED'));

    return new Promise<void>((resolve, reject) => {
      set({
        request: { mode: initialized ? 'unlock' : 'setup', reason, resolve, reject },
        modalError: null,
        busy: false,
      });
    });
  },

  setup: async (password) => {
    set({ busy: true, modalError: null });
    try {
      await vaultService.setup(password);
      const request = get().request;
      set({ busy: false, initialized: true, unlocked: true, request: null, modalError: null });
      request?.resolve();
      return true;
    } catch (error) {
      set({ busy: false, modalError: getErrorMessage(error) });
      return false;
    }
  },

  unlock: async (password) => {
    set({ busy: true, modalError: null });
    try {
      await vaultService.unlock(password);
      const request = get().request;
      set({ busy: false, initialized: true, unlocked: true, request: null, modalError: null });
      request?.resolve();
      return true;
    } catch (error) {
      const message = error instanceof AppError && error.code === 'VAULT_MALFORMED'
        ? error.message
        : 'Contraseña maestra incorrecta.';
      set({ busy: false, modalError: message });
      return false;
    }
  },

  lock: () => {
    vaultService.lock();
    set({ unlocked: false, modalError: null });
  },

  closeRequest: () => {
    if (get().busy) return;
    const request = get().request;
    set({ request: null, modalError: null });
    request?.reject(new AppError('VAULT_CANCELLED'));
  },

  clearModalError: () => {
    if (get().modalError !== null) set({ modalError: null });
  },
}));
