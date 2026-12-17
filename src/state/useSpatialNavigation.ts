import { useEffect } from 'react';
import {
  findSpatialTarget,
  type SpatialCandidate,
  type SpatialDirection,
  type SpatialRect,
} from '../services/a11y/spatialFocus';

const DIRECTION_KEYS: Record<string, SpatialDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const FOCUSABLE_SELECTOR =
  'a[href], button, select, input:not([type="hidden"]), textarea, [tabindex]';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function toRect(element: Element): SpatialRect {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

function visibleFocusable(scope: ParentNode): HTMLElement[] {
  const nodes = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const out: HTMLElement[] = [];
  for (const el of nodes) {
    if (el.hasAttribute('disabled')) continue;
    if (el.getAttribute('aria-hidden') === 'true') continue;
    if (el.closest('.sr-only, .skip-link, [aria-hidden="true"], [data-spatial-skip="true"]')) continue;
    if (el.tabIndex < 0) continue;
    if ((el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) && el.disabled) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth) {
      continue;
    }
    out.push(el);
  }
  return out;
}

/**
 * Permite moverse con las flechas del mando a distancia entre los controles visibles
 * (shell de la app o capa de modal activa). No interfiere con el reproductor, con campos
 * de texto/selectores/deslizadores ni con atajos con modificadores.
 */
export function useSpatialNavigation(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const direction = DIRECTION_KEYS[event.key];
      if (!direction) return;
      // El reproductor gestiona sus propias flechas (avance/retroceso, volumen, zapping).
      if (document.querySelector('[data-testid="player-overlay"]')) return;
      if (isEditableTarget(event.target)) return;

      const modalLayers = document.querySelectorAll<HTMLElement>('[data-modal-layer]');
      const scope: ParentNode =
        modalLayers.length > 0
          ? modalLayers[modalLayers.length - 1]!
          : (document.querySelector('.app-shell') ?? document);

      const candidates = visibleFocusable(scope).filter((el) => el !== document.activeElement);
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;

      let target: HTMLElement | null = null;
      if (
        active &&
        active !== document.body &&
        active !== document.documentElement &&
        scope.contains(active)
      ) {
        const items: Array<SpatialCandidate<HTMLElement>> = candidates.map((el) => ({
          rect: toRect(el),
          data: el,
        }));
        target = findSpatialTarget(toRect(active), items, direction);
      } else {
        // Sin foco previo: cualquier flecha lleva al primer control visible en orden de lectura.
        const sorted = [...candidates].sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return ra.top - rb.top || ra.left - rb.left;
        });
        target = sorted[0] ?? null;
      }

      if (!target) return;
      event.preventDefault();
      document
        .querySelectorAll('.spatial-focus')
        .forEach((el) => el.classList.remove('spatial-focus'));
      target.classList.add('spatial-focus');
      target.addEventListener('blur', () => target.classList.remove('spatial-focus'), { once: true });
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
