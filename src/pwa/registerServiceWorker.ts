import { useUiStore } from '../state/uiStore';

/**
 * Registra el service worker de producción (`/sw.js`). En desarrollo no se registra
 * para evitar que el navegador sirva recursos cacheados obsoletos.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  const register = (): void => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              useUiStore.getState().pushToast({
                kind: 'info',
                title: 'Nueva versión disponible',
                message: 'Recarga la página para aplicar la actualización de Butaca.',
              });
            }
          });
        });
      })
      .catch(() => {
        // Sin service worker la app sigue funcionando con normalidad.
      });
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
