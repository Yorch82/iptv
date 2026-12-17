import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Clapperboard,
  FileUp,
  Info,
  KeyRound,
  Link2,
  ListPlus,
  LockKeyhole,
  Monitor,
  MonitorPlay,
  Moon,
  Pencil,
  RefreshCw,
  Server,
  ShieldCheck,
  Sun,
  Trash2,
  Tv,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { getErrorMessage, isVaultCancelled } from '../../domain/errors';
import {
  errorCodeHint,
  formatBytes,
  formatCount,
  formatDateTime,
  formatRelativeTime,
  pluralize,
  sourceTypeLabel,
  sourceTypeShortLabel,
} from '../../domain/format';
import type { ListRecord } from '../../domain/models';
import { getProxyToken, setProxyToken } from '../../services/proxyConfig';
import { checkProxyHealth } from '../../services/proxyClient';
import { epgOrigin } from '../../services/epg/epgSource';
import { useDialogStore } from '../../state/dialogStore';
import { useEpgStore, type EpgJobState } from '../../state/epgStore';
import { useListsStore, type SyncState } from '../../state/listsStore';
import { useUiStore, type ThemePreference } from '../../state/uiStore';
import { useVaultStore } from '../../state/vaultStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageHeader } from '../components/PageHeader';
import { SyncProgressPanel } from '../components/SyncProgressPanel';

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: typeof Moon }> = [
  { value: 'dark', label: 'Oscuro', icon: Moon },
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'system', label: 'Sistema', icon: Monitor },
];

export function SettingsScreen() {
  const lists = useListsStore((state) => state.lists);
  const activeListId = useListsStore((state) => state.activeListId);
  const syncStates = useListsStore((state) => state.syncStates);
  const setActiveList = useListsStore((state) => state.setActiveList);
  const refreshList = useListsStore((state) => state.refreshList);
  const cancelSync = useListsStore((state) => state.cancelSync);
  const deleteList = useListsStore((state) => state.deleteList);
  const epgStates = useEpgStore((state) => state.states);
  const refreshEpg = useEpgStore((state) => state.refreshEpg);
  const cancelEpg = useEpgStore((state) => state.cancelEpg);
  const openAddList = useDialogStore((state) => state.openAddList);
  const openEditList = useDialogStore((state) => state.openEditList);
  const pushToast = useUiStore((state) => state.pushToast);
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);

  const vaultInitialized = useVaultStore((state) => state.initialized);
  const vaultUnlocked = useVaultStore((state) => state.unlocked);
  const ensureUnlocked = useVaultStore((state) => state.ensureUnlocked);
  const lockVault = useVaultStore((state) => state.lock);

  const [deleteTarget, setDeleteTarget] = useState<ListRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [proxyStatus, setProxyStatus] = useState<'checking' | 'ok' | 'error'>('checking');
  const [proxyTokenRequired, setProxyTokenRequired] = useState(false);
  const [proxyTokenInput, setProxyTokenInput] = useState(() => getProxyToken());

  const runProxyCheck = useCallback(async (): Promise<void> => {
    setProxyStatus('checking');
    const health = await checkProxyHealth();
    setProxyStatus(health.ok ? 'ok' : 'error');
    setProxyTokenRequired(Boolean(health.tokenRequired));
  }, []);

  useEffect(() => {
    void runProxyCheck();
  }, [runProxyCheck]);

  const handleRefresh = async (list: ListRecord): Promise<void> => {
    try {
      await refreshList(list.id);
    } catch (error) {
      if (isVaultCancelled(error)) return;
      pushToast({ kind: 'error', title: 'No se pudo actualizar la lista', message: getErrorMessage(error) });
    }
  };

  const handleRefreshFile = async (list: ListRecord, file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      await refreshList(list.id, file);
    } catch (error) {
      pushToast({ kind: 'error', title: 'No se pudo actualizar la lista', message: getErrorMessage(error) });
    }
  };

  const handleActivate = (list: ListRecord): void => {
    setActiveList(list.id);
    pushToast({
      kind: 'info',
      title: 'Lista activa cambiada',
      message: `Ahora se muestra «${list.name}».`,
    });
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteList(deleteTarget.id);
      setDeleteTarget(null);
    } catch (error) {
      pushToast({ kind: 'error', title: 'No se pudo eliminar la lista', message: getErrorMessage(error) });
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveProxyToken = (): void => {
    setProxyToken(proxyTokenInput);
    setProxyTokenInput(proxyTokenInput.trim());
    pushToast({
      kind: 'info',
      title: 'Token del proxy guardado',
      message: 'Se usará en las próximas descargas y actualizaciones de listas.',
    });
  };

  const handleVaultAction = (): void => {
    if (vaultUnlocked) {
      lockVault();
      pushToast({
        kind: 'info',
        title: 'Caja fuerte bloqueada',
        message: 'Las credenciales seguirán cifradas hasta que vuelvas a desbloquearla.',
      });
      return;
    }
    void ensureUnlocked(
      vaultInitialized === false
        ? 'Crea una contraseña maestra para guardar tus URLs con token y credenciales Xtream.'
        : 'Introduce tu contraseña maestra para desbloquear la caja fuerte.',
    ).catch(() => undefined);
  };

  const vaultLabel =
    vaultInitialized === null
      ? 'Comprobando…'
      : vaultInitialized === false
        ? 'Sin configurar'
        : vaultUnlocked
          ? 'Desbloqueada'
          : 'Bloqueada';
  const vaultTone = vaultUnlocked ? 'ok' : vaultInitialized === false ? 'warn' : 'neutral';

  return (
    <>
      <PageHeader
        eyebrow="Ajustes"
        title="Tus listas, tu caja fuerte"
        subtitle="Gestiona tus fuentes, protege tus credenciales y elige cómo se ve Butaca."
        actions={
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => openAddList()}
            data-testid="settings-add-list"
          >
            <ListPlus size={17} aria-hidden="true" />
            Añadir lista
          </button>
        }
      />

      <div className="settings-grid">
        <section className="settings-card settings-card--lists" aria-labelledby="lists-heading">
          <div className="settings-card-head">
            <span className="settings-card-icon">
              <ListPlus size={20} aria-hidden="true" />
            </span>
            <div className="settings-card-heading">
              <h2 id="lists-heading" className="settings-card-title">
                Tus listas
              </h2>
              <p className="settings-card-sub">
                {lists.length === 0
                  ? 'Aún no has añadido ninguna fuente.'
                  : `${pluralize(lists.length, 'lista guardada', 'listas guardadas')} en este dispositivo.`}
              </p>
            </div>
            {lists.length > 0 && (
              <span className="badge badge--soft">{formatCount(lists.length)}</span>
            )}
          </div>

          {lists.length === 0 ? (
            <div className="empty-panel empty-panel--compact" data-testid="settings-no-lists">
              <span className="empty-icon">
                <ListPlus size={24} aria-hidden="true" />
              </span>
              <h3 className="empty-title">Empieza con tu primera lista</h3>
              <p className="empty-text">
                Añade una URL M3U, un archivo local o tu cuenta Xtream Codes. No hay ninguna lista ni
                contenido por defecto.
              </p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => openAddList()}
                data-testid="settings-empty-add"
              >
                <ListPlus size={17} aria-hidden="true" />
                Añadir mi primera lista
              </button>
            </div>
          ) : (
            <div className="list-stack">
              {lists.map((list) => (
                <ListCard
                  key={list.id}
                  list={list}
                  active={list.id === activeListId}
                  syncState={syncStates[list.id]}
                  epgState={epgStates[list.id]}
                  onRefreshEpg={() => void refreshEpg(list.id)}
                  onCancelEpg={() => cancelEpg(list.id)}
                  onActivate={() => handleActivate(list)}
                  onRefresh={() => void handleRefresh(list)}
                  onPickFile={(file) => void handleRefreshFile(list, file)}
                  onEdit={() => openEditList(list.id)}
                  onDelete={() => setDeleteTarget(list)}
                  onCancel={() => cancelSync(list.id)}
                />
              ))}
            </div>
          )}
        </section>

        <div className="settings-side">
          <section className="settings-card" aria-labelledby="vault-heading">
            <div className="settings-card-head">
              <span className={`settings-card-icon${vaultUnlocked ? ' is-ok' : ''}`}>
                {vaultUnlocked ? <ShieldCheck size={20} aria-hidden="true" /> : <LockKeyhole size={20} aria-hidden="true" />}
              </span>
              <div className="settings-card-heading">
                <h2 id="vault-heading" className="settings-card-title">
                  Caja fuerte
                </h2>
                <p className="settings-card-sub">Argon2id + AES-256-GCM</p>
              </div>
              <span className={`status-badge status-badge--${vaultTone}`} data-testid="vault-status">
                {vaultLabel}
              </span>
            </div>
            <p className="settings-card-text">
              Las URLs de lista con tokens y las credenciales Xtream se cifran con tu contraseña maestra.
              La clave solo vive en memoria mientras la caja fuerte está desbloqueada.
            </p>
            <div className="settings-card-actions">
              {vaultInitialized === false && (
                <button type="button" className="btn btn--primary btn--sm" onClick={handleVaultAction}>
                  <ShieldCheck size={15} aria-hidden="true" />
                  Crear caja fuerte
                </button>
              )}
              {vaultInitialized === true && !vaultUnlocked && (
                <button type="button" className="btn btn--primary btn--sm" onClick={handleVaultAction}>
                  <LockKeyhole size={15} aria-hidden="true" />
                  Desbloquear
                </button>
              )}
              {vaultUnlocked && (
                <button type="button" className="btn btn--secondary btn--sm" onClick={handleVaultAction}>
                  <LockKeyhole size={15} aria-hidden="true" />
                  Bloquear caja fuerte
                </button>
              )}
            </div>
            {vaultInitialized === false && (
              <p className="settings-card-note">
                <Info size={14} aria-hidden="true" />
                Si olvidas la contraseña maestra no podrás recuperar las credenciales cifradas.
              </p>
            )}
          </section>

          <section className="settings-card" aria-labelledby="theme-heading">
            <div className="settings-card-head">
              <span className="settings-card-icon">
                <Sun size={20} aria-hidden="true" />
              </span>
              <div className="settings-card-heading">
                <h2 id="theme-heading" className="settings-card-title">
                  Apariencia
                </h2>
                <p className="settings-card-sub">Tema de la interfaz</p>
              </div>
            </div>
            <div className="segmented" role="group" aria-label="Tema de la interfaz">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`segmented-btn${theme === option.value ? ' is-active' : ''}`}
                  aria-pressed={theme === option.value}
                  onClick={() => setTheme(option.value)}
                  data-testid={`theme-${option.value}`}
                >
                  <option.icon size={16} aria-hidden="true" />
                  {option.label}
                </button>
              ))}
            </div>
            <p className="settings-card-note">
              <Info size={14} aria-hidden="true" />
              Con «Sistema» se sigue la preferencia claro/oscuro de tu dispositivo.
            </p>
          </section>

          <section className="settings-card" aria-labelledby="proxy-heading">
            <div className="settings-card-head">
              <span className={`settings-card-icon${proxyStatus === 'ok' ? ' is-ok' : ''}`}>
                {proxyStatus === 'ok' ? <Wifi size={20} aria-hidden="true" /> : <WifiOff size={20} aria-hidden="true" />}
              </span>
              <div className="settings-card-heading">
                <h2 id="proxy-heading" className="settings-card-title">
                  Proxy local
                </h2>
                <p className="settings-card-sub">Conexión con /proxy</p>
              </div>
              <span
                className={`status-badge status-badge--${proxyStatus === 'ok' ? 'ok' : proxyStatus === 'checking' ? 'neutral' : 'error'}`}
                data-testid="proxy-status"
              >
                {proxyStatus === 'ok' ? 'Activo' : proxyStatus === 'checking' ? 'Comprobando…' : 'Sin conexión'}
              </span>
            </div>
            <p className="settings-card-text">
              El proxy local incluido descarga las listas y reenvía los streams evitando bloqueos de CORS.
              Solo acepta peticiones de tu propio equipo.
            </p>
            {proxyStatus === 'error' && (
              <div className="alert alert--error alert--compact" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>No responde. Arranca el servidor con «npm run dev» o «npm start» y vuelve a comprobar.</span>
              </div>
            )}
            {proxyStatus === 'ok' && proxyTokenRequired && (
              <div className="proxy-token-box">
                <div className="alert alert--warning alert--compact" role="status">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>
                    El proxy está protegido con PROXY_TOKEN. Introduce el mismo token para que Butaca pueda
                    descargar listas y streams.
                  </span>
                </div>
                <div className="inline-field">
                  <input
                    type="password"
                    className="input"
                    value={proxyTokenInput}
                    onChange={(event) => setProxyTokenInput(event.target.value)}
                    placeholder="Token del proxy"
                    aria-label="Token del proxy"
                    autoComplete="off"
                    data-testid="proxy-token-input"
                  />
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={handleSaveProxyToken}
                    disabled={!proxyTokenInput.trim()}
                    data-testid="proxy-token-save"
                  >
                    <KeyRound size={15} aria-hidden="true" />
                    Guardar token
                  </button>
                </div>
              </div>
            )}
            <div className="settings-card-actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => void runProxyCheck()}
                disabled={proxyStatus === 'checking'}
                data-testid="proxy-recheck"
              >
                <RefreshCw size={15} className={proxyStatus === 'checking' ? 'spin' : undefined} aria-hidden="true" />
                Comprobar de nuevo
              </button>
            </div>
          </section>
        </div>
      </div>

      <p className="settings-foot">
        Butaca 0.1.0 · Tus listas, tu catálogo y tus credenciales se quedan en este dispositivo. Butaca no
        incluye contenido ni listas por defecto.
      </p>

      {deleteTarget && (
        <ConfirmDialog
          title="Eliminar lista"
          message={
            <>
              <p>
                ¿Seguro que quieres eliminar <strong>«{deleteTarget.name}»</strong>?
              </p>
              <p>
                Se borrarán su catálogo local{deleteTarget.secretRef ? ' y sus credenciales cifradas' : ''}.
                Esta acción no se puede deshacer.
              </p>
            </>
          }
          confirmLabel="Eliminar lista"
          busy={deleting}
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        />
      )}
    </>
  );
}

function epgSourceLabel(list: ListRecord): string | null {
  const origin = epgOrigin(list);
  if (!origin) return null;
  if (origin === 'xtream') return 'Xtream · xmltv.php';
  if (origin === 'header') return 'Detectada en la lista M3U';
  return 'URL personalizada';
}

interface EpgSummaryProps {
  list: ListRecord;
  state: EpgJobState | undefined;
  onRefresh: () => void;
  onCancel: () => void;
}

function EpgSummary({ list, state, onRefresh, onCancel }: EpgSummaryProps) {
  const origin = epgOrigin(list);
  const running = state?.status === 'running';
  const epg = list.epg;
  const sourceLabel = epgSourceLabel(list);
  const host = list.sourceMeta.epgSourceHost ?? epg?.sourceHost ?? null;

  if (!origin) {
    return (
      <div className="list-epg list-epg--off" data-testid="epg-status" data-epg-state="none">
        <span className="list-epg-icon">
          <CalendarClock size={15} aria-hidden="true" />
        </span>
        <p className="list-epg-text">
          Sin guía XMLTV. Añade una URL de guía al editar la lista o incluye <code>x-tvg-url</code> en
          tu M3U.
        </p>
      </div>
    );
  }

  const percent = running ? (state?.progress?.percent ?? null) : null;
  const lastError = epg?.lastError ?? (state?.status === 'error' ? state.error : null);
  const stateAttr = running ? 'running' : lastError ? 'error' : epg?.status === 'ok' ? 'ok' : 'idle';

  return (
    <div className="list-epg" data-testid="epg-status" data-epg-state={stateAttr}>
      <span className="list-epg-icon">
        <CalendarClock size={15} aria-hidden="true" />
      </span>
      <div className="list-epg-body">
        <p className="list-epg-title">
          Guía XMLTV
          <span className="list-epg-source">
            {sourceLabel}
            {host ? ` · ${host}` : ''}
          </span>
        </p>
        {running && state?.progress ? (
          <>
            <p className="list-epg-detail" data-testid="epg-progress">
              {state.progress.message}
            </p>
            <div
              className={`list-epg-bar${percent === null ? ' is-indeterminate' : ''}`}
              role="progressbar"
              aria-label="Progreso de la guía XMLTV"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? undefined}
            >
              <span style={percent === null ? undefined : { width: `${Math.max(2, percent)}%` }} />
            </div>
          </>
        ) : epg?.status === 'ok' && epg.updatedAt ? (
          <p className="list-epg-detail" data-testid="epg-summary">
            {pluralize(epg.channelCount, 'canal', 'canales')} · {formatCount(epg.programCount)}{' '}
            {epg.programCount === 1 ? 'programa' : 'programas'} · actualizada{' '}
            {formatRelativeTime(epg.updatedAt)}
          </p>
        ) : lastError ? (
          <p className="list-epg-detail list-epg-detail--error" data-testid="epg-error">
            {lastError.message}
          </p>
        ) : (
          <p className="list-epg-detail">Guía disponible, sin descargar todavía.</p>
        )}
        {!running && epg?.status === 'ok' && epg.lastError && (
          <p className="list-epg-detail list-epg-detail--error">
            El último intento falló: {epg.lastError.message}
          </p>
        )}
      </div>
      {running ? (
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onCancel}
          data-testid="epg-cancel"
        >
          Cancelar
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onRefresh}
          data-testid="epg-refresh"
        >
          <RefreshCw size={14} aria-hidden="true" />
          Actualizar guía
        </button>
      )}
    </div>
  );
}

interface ListCardProps {
  list: ListRecord;
  active: boolean;
  syncState: SyncState | undefined;
  epgState: EpgJobState | undefined;
  onRefreshEpg: () => void;
  onCancelEpg: () => void;
  onActivate: () => void;
  onRefresh: () => void;
  onPickFile: (file: File | undefined) => void;
  onEdit: () => void;
  onDelete: () => void;
  onCancel: () => void;
}

function ListCard({
  list,
  active,
  syncState,
  epgState,
  onRefreshEpg,
  onCancelEpg,
  onActivate,
  onRefresh,
  onPickFile,
  onEdit,
  onDelete,
  onCancel,
}: ListCardProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const running = syncState?.status === 'running';
  const error =
    syncState?.status === 'error' && syncState.error ? syncState.error : (list.lastError ?? null);
  const hasCatalog = Boolean(list.activeGeneration);
  const isFile = list.sourceType === 'm3u-file';

  const TypeIcon = list.sourceType === 'm3u-url' ? Link2 : list.sourceType === 'm3u-file' ? FileUp : Server;

  const sourceDetail = isFile
    ? [list.sourceMeta.fileName || 'Archivo local', list.sourceMeta.fileSize ? formatBytes(list.sourceMeta.fileSize) : null]
        .filter(Boolean)
        .join(' · ')
    : list.sourceMeta.displayHost || 'Servidor';

  const lastUpdatedText = list.lastUpdated
    ? `Actualizada ${formatRelativeTime(list.lastUpdated)}`
    : hasCatalog
      ? 'Catálogo disponible'
      : 'Nunca actualizada';

  return (
    <article
      className={`list-card${active ? ' is-active' : ''}`}
      data-testid="list-card"
      data-list-name={list.name}
      data-list-id={list.id}
      aria-label={`Lista ${list.name}`}
    >
      <div className="list-card-head">
        <span className="list-type-icon">
          <TypeIcon size={20} aria-hidden="true" />
        </span>
        <div className="list-card-heading">
          <div className="list-card-title-row">
            <h3 className="list-card-name">{list.name}</h3>
            {active && (
              <span className="badge badge--accent" data-testid="active-badge">
                <Check size={12} aria-hidden="true" />
                Activa
              </span>
            )}
          </div>
          <p className="list-card-meta">
            <span className="badge badge--type">{sourceTypeShortLabel(list.sourceType)}</span>
            <span className="list-card-source" title={sourceTypeLabel(list.sourceType)}>
              {sourceDetail}
            </span>
          </p>
        </div>
      </div>

      {hasCatalog ? (
        <div className="list-counts" aria-label="Contenido clasificado">
          <span className="count-chip">
            <Tv size={14} aria-hidden="true" />
            {pluralize(list.counts.live, 'canal', 'canales')}
          </span>
          <span className="count-chip">
            <Clapperboard size={14} aria-hidden="true" />
            {pluralize(list.counts.movies, 'película', 'películas')}
          </span>
          <span className="count-chip">
            <MonitorPlay size={14} aria-hidden="true" />
            {pluralize(list.counts.series, 'serie', 'series')}
          </span>
        </div>
      ) : (
        !running && <p className="list-no-catalog">Todavía no hay catálogo descargado para esta lista.</p>
      )}

      <EpgSummary list={list} state={epgState} onRefresh={onRefreshEpg} onCancel={onCancelEpg} />

      {running && syncState && <SyncProgressPanel state={syncState} onCancel={onCancel} />}

      {!running && error && (
        <div className="alert alert--error alert--compact" role="alert" data-testid="list-error">
          <AlertCircle size={17} aria-hidden="true" />
          <div>
            <p className="alert-title">No se pudo actualizar la lista</p>
            <p className="alert-text">{error.message}</p>
            <p className="alert-hint">
              {hasCatalog
                ? `Se conserva la copia anterior. ${errorCodeHint(error.code)}`
                : errorCodeHint(error.code)}
            </p>
          </div>
        </div>
      )}

      {!running && !error && syncState?.status === 'success' && (
        <p className="list-inline-status list-inline-status--ok">
          <CheckCircle2 size={15} aria-hidden="true" />
          Actualización completada correctamente.
        </p>
      )}
      {!running && !error && syncState?.status === 'cancelled' && (
        <p className="list-inline-status">
          <Info size={15} aria-hidden="true" />
          {hasCatalog
            ? 'Última actualización cancelada. Se conserva la copia anterior.'
            : 'Última actualización cancelada. No se guardó ningún dato.'}
        </p>
      )}

      <div className="list-card-foot">
        <span className="list-updated" title={formatDateTime(list.lastUpdated)}>
          {lastUpdatedText}
        </span>
        <div className="list-card-actions">
          {!active && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onActivate}
              data-testid="list-use"
            >
              <Check size={15} aria-hidden="true" />
              Usar
            </button>
          )}
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => {
              if (isFile) fileInputRef.current?.click();
              else onRefresh();
            }}
            disabled={running}
            title={
              isFile
                ? 'Elegir de nuevo el archivo M3U para actualizar la lista'
                : 'Volver a descargar y clasificar la lista'
            }
            data-testid="list-refresh"
          >
            <RefreshCw size={15} className={running ? 'spin' : undefined} aria-hidden="true" />
            {running ? 'Actualizando…' : error ? 'Reintentar' : isFile ? 'Cambiar archivo' : 'Actualizar'}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onEdit}
            data-testid="list-edit"
          >
            <Pencil size={15} aria-hidden="true" />
            Editar
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm btn--danger-text"
            onClick={onDelete}
            data-testid="list-delete"
          >
            <Trash2 size={15} aria-hidden="true" />
            Eliminar
          </button>
          {isFile && (
            <input
              ref={fileInputRef}
              type="file"
              accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain"
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                onPickFile(event.target.files?.[0]);
                event.target.value = '';
              }}
              data-testid="list-refresh-file-input"
            />
          )}
        </div>
      </div>
    </article>
  );
}
