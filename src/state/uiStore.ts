import { create } from 'zustand';
import { newUuid } from '../domain/ids';

export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export interface Toast {
  id: string;
  kind: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

const THEME_STORAGE_KEY = 'butaca:theme';
const TOAST_DURATION_MS = 4500;
const ERROR_TOAST_DURATION_MS = 6500;

interface UiState {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  toasts: Toast[];
  setTheme: (theme: ThemePreference) => void;
  pushToast: (toast: Omit<Toast, 'id'>) => void;
  dismissToast: (id: string) => void;
}

function systemPrefersLight(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches;
}

function resolveTheme(theme: ThemePreference): ResolvedTheme {
  if (theme === 'system') return systemPrefersLight() ? 'light' : 'dark';
  return theme;
}

function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0d0f12' : '#f4efe6');
}

function readStoredTheme(): ThemePreference {
  if (typeof window === 'undefined') return 'dark';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'dark';
  } catch {
    // Algunos contextos (iframes sandbox, privacidad estricta) bloquean localStorage.
    return 'dark';
  }
}

let systemListenerAttached = false;

export const useUiStore = create<UiState>((set, get) => ({
  theme: 'dark',
  resolvedTheme: 'dark',
  toasts: [],

  setTheme: (theme) => {
    const resolved = resolveTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Sin persistencia: el tema sigue funcionando en esta sesión.
    }
    applyThemeToDocument(resolved);
    set({ theme, resolvedTheme: resolved });
  },

  pushToast: (toast) => {
    const id = newUuid();
    set((state) => ({ toasts: [...state.toasts.slice(-3), { ...toast, id }] }));
    const duration = toast.kind === 'error' ? ERROR_TOAST_DURATION_MS : TOAST_DURATION_MS;
    window.setTimeout(() => get().dismissToast(id), duration);
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },
}));

/** Aplica el tema guardado y escucha cambios del sistema cuando el tema es "system". */
export function initTheme(): void {
  const theme = readStoredTheme();
  const resolved = resolveTheme(theme);
  applyThemeToDocument(resolved);
  useUiStore.setState({ theme, resolvedTheme: resolved });

  if (!systemListenerAttached && typeof window !== 'undefined') {
    systemListenerAttached = true;
    const media = window.matchMedia('(prefers-color-scheme: light)');
    media.addEventListener('change', () => {
      const current = useUiStore.getState().theme;
      if (current !== 'system') return;
      const next = resolveTheme('system');
      applyThemeToDocument(next);
      useUiStore.setState({ resolvedTheme: next });
    });
  }
}
