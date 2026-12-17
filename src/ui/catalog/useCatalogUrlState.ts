import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { GroupRecord } from '../../domain/models';

/**
 * Sincroniza el grupo seleccionado con `?grupo=<key>`. Si el grupo ya no existe
 * (por cambio de lista o corrección de clasificación), limpia el parámetro.
 */
export function useCatalogUrlState(groups: GroupRecord[], groupsLoading: boolean) {
  const [searchParams, setSearchParams] = useSearchParams();
  const groupParam = searchParams.get('grupo');
  const selectedGroup = groups.find((group) => group.key === groupParam) ?? null;

  useEffect(() => {
    if (groupsLoading || !groupParam || groups.length === 0) return;
    if (groups.some((group) => group.key === groupParam)) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('grupo');
        return next;
      },
      { replace: true },
    );
  }, [groupsLoading, groupParam, groups, setSearchParams]);

  const selectGroup = useCallback(
    (key: string | null): void => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (key) next.set('grupo', key);
          else next.delete('grupo');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  return { searchParams, setSearchParams, selectedGroup, selectGroup };
}
