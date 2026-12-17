import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { getErrorMessage, isVaultCancelled } from '../../domain/errors';
import { errorCodeHint, formatDateTime } from '../../domain/format';
import type { ListRecord } from '../../domain/models';
import { useListsStore } from '../../state/listsStore';
import { useUiStore } from '../../state/uiStore';
import { PageHeader } from '../components/PageHeader';
import { SyncProgressPanel } from '../components/SyncProgressPanel';
import { Onboarding } from '../screens/Onboarding';

interface CatalogShellProps {
  kind: 'live' | 'movie' | 'series';
  eyebrow: string;
  title: string;
  subtitle: string;
  children: (context: { list: ListRecord; generation: string }) => ReactNode;
}

/**
 * Marco común de las secciones del catálogo: onboarding si no hay listas, cabecera,
 * progreso/errores de la lista activa y renderizado del navegador cuando hay catálogo.
 */
export function CatalogShell({ kind, eyebrow, title, subtitle, children }: CatalogShellProps) {
  const navigate = useNavigate();
  const lists = useListsStore((state) => state.lists);
  const activeListId = useListsStore((state) => state.activeListId);
  const syncStates = useListsStore((state) => state.syncStates);
  const refreshList = useListsStore((state) => state.refreshList);
  const cancelSync = useListsStore((state) => state.cancelSync);
  const pushToast = useUiStore((state) => state.pushToast);

  if (lists.length === 0) return <Onboarding />;

  const activeList = lists.find((list) => list.id === activeListId) ?? lists[0] ?? null;
  if (!activeList) return <Onboarding />;

  const syncState = syncStates[activeList.id];
  const running = syncState?.status === 'running';
  const hasCatalog = Boolean(activeList.activeGeneration);
  const liveError =
    syncState?.status === 'error' && syncState.error
      ? syncState.error
      : (activeList.lastError ?? null);

  const handleRefresh = async (): Promise<void> => {
    try {
      await refreshList(activeList.id);
    } catch (error) {
      if (isVaultCancelled(error)) return;
      pushToast({ kind: 'error', title: 'No se pudo actualizar la lista', message: getErrorMessage(error) });
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        subtitle={subtitle}
        actions={
          <>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => navigate('/ajustes')}
            >
              Gestionar listas
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void handleRefresh()}
              disabled={running}
              data-testid="catalog-refresh"
            >
              <RefreshCw size={15} className={running ? 'spin' : undefined} aria-hidden="true" />
              {running ? 'Actualizando…' : 'Actualizar'}
            </button>
          </>
        }
      />

      {running && syncState && (
        <SyncProgressPanel state={syncState} onCancel={() => cancelSync(activeList.id)} />
      )}

      {!hasCatalog && !running && (
        <div className="empty-panel empty-panel--left" data-testid="no-catalog-panel">
          <span className={`empty-icon${liveError ? ' empty-icon--error' : ''}`}>
            {liveError ? <AlertCircle size={24} aria-hidden="true" /> : <RefreshCw size={24} aria-hidden="true" />}
          </span>
          <h2 className="empty-title">
            {liveError ? 'No se pudo cargar esta lista' : 'Esta lista todavía no tiene catálogo'}
          </h2>
          <p className="empty-text">
            {liveError
              ? liveError.message
              : `«${activeList.name}» está guardada pero aún no se ha analizado. Actualízala para descargar y clasificar su contenido.`}
          </p>
          {liveError && <p className="empty-hint">{errorCodeHint(liveError.code)}</p>}
          <div className="empty-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleRefresh()}
              data-testid="catalog-retry"
            >
              <RefreshCw size={16} aria-hidden="true" />
              Reintentar
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => navigate('/ajustes')}>
              Editar lista
            </button>
          </div>
        </div>
      )}

      {hasCatalog && liveError && !running && (
        <div className="alert alert--warning" role="alert" data-testid="stale-cache-alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div>
            <p className="alert-title">La última actualización falló</p>
            <p className="alert-text">
              {liveError.message} Se sigue mostrando la copia guardada el{' '}
              {formatDateTime(activeList.lastUpdated)}.
            </p>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void handleRefresh()}>
            Reintentar
          </button>
        </div>
      )}

      {hasCatalog && activeList.activeGeneration && (
        <div className="catalog-stage" data-catalog-kind={kind}>
          {children({ list: activeList, generation: activeList.activeGeneration })}
        </div>
      )}
    </>
  );
}
