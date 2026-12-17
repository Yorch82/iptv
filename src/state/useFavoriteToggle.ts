import { useCallback } from 'react';
import type { ListRecord } from '../domain/models';
import type { FavoriteInput } from '../services/library/libraryService';
import { toggleFavoriteAction } from './libraryActions';
import { useUiStore } from './uiStore';

/** Envuelve el toggle de favorito con aviso de error por toast. */
export function useFavoriteToggle(list: Pick<ListRecord, 'id' | 'name'> | null) {
  const pushToast = useUiStore((state) => state.pushToast);
  return useCallback(
    async (input: FavoriteInput): Promise<void> => {
      if (!list) return;
      try {
        await toggleFavoriteAction(list, input);
      } catch {
        pushToast({
          kind: 'error',
          title: 'No se pudo actualizar favoritos',
          message: 'Vuelve a intentarlo en unos segundos.',
        });
      }
    },
    [list, pushToast],
  );
}
