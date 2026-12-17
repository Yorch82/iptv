import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ChevronRight,
  Clapperboard,
  Heart,
  ListPlus,
  MonitorPlay,
  Play,
  RefreshCw,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { getEpisodesForSeries } from '../../data/db/catalogQueries';
import { getErrorMessage, isVaultCancelled } from '../../domain/errors';
import {
  errorCodeHint,
  extractYearFromName,
  formatCount,
  formatEpisodeCode,
  formatRelativeTime,
  pluralize,
  shortYear,
} from '../../domain/format';
import type {
  CatalogItemRecord,
  EpisodeRecord,
  ListRecord,
  SeriesRecord,
} from '../../domain/models';
import { useDialogStore } from '../../state/dialogStore';
import {
  clearHistoryAction,
  favoriteInputFromItem,
  favoriteInputFromSeries,
  removeHistoryAction,
  removeProgressAction,
  toggleFavoriteAction,
} from '../../state/libraryActions';
import {
  useLibraryStore,
} from '../../state/libraryStore';
import {
  useLibraryViews,
  type FavoriteView,
  type HistoryView,
  type ProgressView,
} from '../../state/libraryHooks';
import { useListsStore } from '../../state/listsStore';
import { usePlayerStore } from '../../state/playerStore';
import { useUiStore } from '../../state/uiStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FavoriteButton } from '../components/FavoriteButton';
import { LazyImage } from '../components/LazyImage';
import { PageHeader } from '../components/PageHeader';
import { SyncProgressPanel } from '../components/SyncProgressPanel';

type FavoriteFilter = 'all' | 'channel' | 'movie' | 'series';

const FAVORITE_FILTERS: Array<{ value: FavoriteFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'channel', label: 'Directo' },
  { value: 'movie', label: 'Películas' },
  { value: 'series', label: 'Series' },
];

function clampPercent(positionSec: number, durationSec: number): number {
  if (!Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.max(0, Math.min(100, (positionSec / durationSec) * 100));
}

function remainingLabel(positionSec: number, durationSec: number): string {
  const remaining = Math.max(0, durationSec - positionSec);
  if (remaining >= 3600) {
    const hours = Math.floor(remaining / 3600);
    const minutes = Math.round((remaining % 3600) / 60);
    return `Quedan ${hours} h ${minutes} min`;
  }
  if (remaining >= 60) return `Quedan ${Math.max(1, Math.round(remaining / 60))} min`;
  return `Quedan ${Math.max(1, Math.ceil(remaining))} s`;
}

function seriesMeta(series: SeriesRecord): string {
  const year = shortYear(series.year);
  const parts: string[] = [];
  if (series.episodeCount > 0) parts.push(pluralize(series.episodeCount, 'episodio', 'episodios'));
  if (year) parts.push(year);
  if (parts.length === 0) {
    const genre = series.genre
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)[0];
    if (genre) parts.push(genre);
  }
  return parts.join(' · ') || 'Serie';
}

export function FavoritesScreen() {
  const navigate = useNavigate();
  const lists = useListsStore((state) => state.lists);
  const activeListId = useListsStore((state) => state.activeListId);
  const syncStates = useListsStore((state) => state.syncStates);
  const refreshList = useListsStore((state) => state.refreshList);
  const cancelSync = useListsStore((state) => state.cancelSync);
  const openAddList = useDialogStore((state) => state.openAddList);
  const pushToast = useUiStore((state) => state.pushToast);

  if (lists.length === 0) {
    return (
      <>
        <PageHeader
          eyebrow="Favoritos"
          title="Lo que quieres volver a ver"
          subtitle="Tus favoritos, el historial reciente y lo que dejaste a medias."
        />
        <div className="empty-panel">
          <span className="empty-icon">
            <Heart size={24} aria-hidden="true" />
          </span>
          <h2 className="empty-title">Aún no hay nada que mostrar</h2>
          <p className="empty-text">
            Añade tu primera lista para empezar. Cuando tengas canales, películas y series, podrás guardar
            aquí tus favoritos.
          </p>
          <button type="button" className="btn btn--primary" onClick={() => openAddList()}>
            <ListPlus size={17} aria-hidden="true" />
            Añadir mi primera lista
          </button>
        </div>
      </>
    );
  }

  const activeList = lists.find((list) => list.id === activeListId) ?? lists[0] ?? null;
  const syncState = activeList ? syncStates[activeList.id] : undefined;
  const running = syncState?.status === 'running';
  const hasCatalog = Boolean(activeList?.activeGeneration);
  const liveError =
    syncState?.status === 'error' && syncState.error
      ? syncState.error
      : (activeList?.lastError ?? null);

  const handleRefresh = async (): Promise<void> => {
    if (!activeList) return;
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
        eyebrow="Favoritos"
        title="Lo que quieres volver a ver"
        subtitle="Tus favoritos, el historial reciente y lo que dejaste a medias."
        actions={
          activeList ? (
            <>
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => navigate('/ajustes')}>
                Gestionar listas
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => void handleRefresh()}
                disabled={running}
              >
                <RefreshCw size={15} className={running ? 'spin' : undefined} aria-hidden="true" />
                {running ? 'Actualizando…' : 'Actualizar'}
              </button>
            </>
          ) : undefined
        }
      />

      {running && syncState && activeList && (
        <SyncProgressPanel state={syncState} onCancel={() => cancelSync(activeList.id)} />
      )}

      {activeList && !hasCatalog && !running && (
        <div className="empty-panel empty-panel--left">
          <span className={`empty-icon${liveError ? ' empty-icon--error' : ''}`}>
            {liveError ? <AlertCircle size={24} aria-hidden="true" /> : <RefreshCw size={24} aria-hidden="true" />}
          </span>
          <h2 className="empty-title">
            {liveError ? 'No se pudo cargar esta lista' : 'Esta lista todavía no tiene catálogo'}
          </h2>
          <p className="empty-text">
            {liveError
              ? liveError.message
              : `«${activeList.name}» está guardada pero aún no se ha analizado.`}
          </p>
          {liveError && <p className="empty-hint">{errorCodeHint(liveError.code)}</p>}
          <div className="empty-actions">
            <button type="button" className="btn btn--primary" onClick={() => void handleRefresh()}>
              <RefreshCw size={16} aria-hidden="true" />
              Reintentar
            </button>
          </div>
        </div>
      )}

      {activeList && activeList.activeGeneration && (
        <LibraryExperience list={activeList} generation={activeList.activeGeneration} />
      )}
    </>
  );
}

function LibraryExperience({ list, generation }: { list: ListRecord; generation: string }) {
  const navigate = useNavigate();
  const openLive = usePlayerStore((state) => state.openLive);
  const openMovie = usePlayerStore((state) => state.openMovie);
  const openEpisodes = usePlayerStore((state) => state.openEpisodes);
  const pushToast = useUiStore((state) => state.pushToast);
  const views = useLibraryViews(list.id, generation);

  const [filter, setFilter] = useState<FavoriteFilter>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const groups = useMemo(
    () => ({
      channels: views.favorites.filter((view) => view.type === 'channel'),
      movies: views.favorites.filter((view) => view.type === 'movie'),
      series: views.favorites.filter((view) => view.type === 'series'),
    }),
    [views.favorites],
  );

  const counts: Record<FavoriteFilter, number> = {
    all: views.favorites.length,
    channel: groups.channels.length,
    movie: groups.movies.length,
    series: groups.series.length,
  };

  useEffect(() => {
    if (filter !== 'all' && counts[filter] === 0) setFilter('all');
  }, [counts, filter]);

  const resumeEpisode = async (episode: EpisodeRecord, series: SeriesRecord): Promise<void> => {
    try {
      const episodes = await getEpisodesForSeries(series.id);
      const listEpisodes = episodes.length > 0 ? episodes : [episode];
      openEpisodes({ list, series, episodes: listEpisodes, episode });
    } catch {
      pushToast({
        kind: 'error',
        title: 'No se pudo abrir el episodio',
        message: 'Actualiza la lista e inténtalo de nuevo.',
      });
    }
  };

  const playChannel = (item: CatalogItemRecord): void => {
    openLive({ list, groupId: item.groupId, groupName: item.groupName, item });
  };

  const openFavorite = (view: FavoriteView): void => {
    if (view.type === 'channel' && view.item) playChannel(view.item);
    else if (view.type === 'movie' && view.item) {
      navigate(`/peliculas?item=${encodeURIComponent(view.item.id)}`);
    } else if (view.type === 'series' && view.series) {
      navigate(`/series?serie=${encodeURIComponent(view.series.id)}`);
    }
  };

  const toggleFavorite = async (view: FavoriteView): Promise<void> => {
    const input =
      view.type === 'series' && view.series
        ? favoriteInputFromSeries(view.series)
        : view.item
          ? favoriteInputFromItem(view.item)
          : null;
    if (!input) return;
    try {
      await toggleFavoriteAction(list, input);
    } catch {
      pushToast({ kind: 'error', title: 'No se pudo actualizar favoritos', message: 'Inténtalo de nuevo.' });
    }
  };

  const openProgress = (view: ProgressView): void => {
    if (view.item) {
      openMovie({ list, item: view.item });
    } else if (view.episode && view.series) {
      void resumeEpisode(view.episode, view.series);
    }
  };

  const removeProgress = async (view: ProgressView): Promise<void> => {
    await removeProgressAction(list.id, view.record.stableKey);
  };

  const openHistory = (view: HistoryView): void => {
    if (view.type === 'channel' && view.item) playChannel(view.item);
    else if (view.type === 'movie' && view.item) openMovie({ list, item: view.item });
    else if (view.type === 'episode' && view.episode && view.series) {
      void resumeEpisode(view.episode, view.series);
    }
  };

  const removeHistory = async (view: HistoryView): Promise<void> => {
    await removeHistoryAction(list.id, view.record.stableKey);
  };

  const confirmClearHistory = async (): Promise<void> => {
    setClearing(true);
    try {
      await clearHistoryAction(list.id);
      setConfirmClear(false);
    } catch {
      pushToast({ kind: 'error', title: 'No se pudo vaciar el historial', message: 'Inténtalo de nuevo.' });
    } finally {
      setClearing(false);
    }
  };

  if (views.error) {
    return (
      <div className="empty-panel empty-panel--compact" role="alert">
        <span className="empty-icon empty-icon--error">
          <AlertCircle size={22} aria-hidden="true" />
        </span>
        <h2 className="empty-title">No se pudo cargar tu biblioteca</h2>
        <p className="empty-text">{views.error}</p>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => useLibraryStore.getState().bump()}
        >
          <RefreshCw size={15} aria-hidden="true" />
          Reintentar
        </button>
      </div>
    );
  }

  if (views.loading && views.favorites.length === 0 && views.progress.length === 0 && views.history.length === 0) {
    return (
      <div className="library" aria-hidden="true">
        <div className="continue-rail">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="skeleton skeleton-continue-card" />
          ))}
        </div>
        <div className="poster-grid">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="skeleton skeleton-poster-card" />
          ))}
        </div>
      </div>
    );
  }

  const hasAnything = views.favorites.length > 0 || views.progress.length > 0 || views.history.length > 0;
  if (!hasAnything) {
    return (
      <div className="empty-panel" data-testid="library-empty">
        <span className="empty-icon">
          <Heart size={24} aria-hidden="true" />
        </span>
        <h2 className="empty-title">Tu biblioteca personal está vacía</h2>
        <p className="empty-text">
          Pulsa el corazón en cualquier canal, película o serie para guardarlo aquí. Cuando empieces a ver
          una película o un episodio, aparecerá en «Continuar viendo» y en el historial reciente.
        </p>
        <div className="empty-actions">
          <button type="button" className="btn btn--primary" onClick={() => navigate('/directo')}>
            <Tv size={16} aria-hidden="true" />
            Ir a Directo
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => navigate('/peliculas')}>
            <Clapperboard size={16} aria-hidden="true" />
            Explorar películas
          </button>
        </div>
      </div>
    );
  }

  const showChannels = (filter === 'all' || filter === 'channel') && groups.channels.length > 0;
  const showMovies = (filter === 'all' || filter === 'movie') && groups.movies.length > 0;
  const showSeries = (filter === 'all' || filter === 'series') && groups.series.length > 0;

  return (
    <div className="library" data-testid="library">
      {views.progress.length > 0 && (
        <section className="library-section" aria-labelledby="continue-heading" data-testid="continue-section">
          <div className="library-section-head">
            <div>
              <p className="eyebrow">Retoma donde lo dejaste</p>
              <h2 id="continue-heading" className="library-title">
                Continuar viendo
              </h2>
            </div>
            <span className="badge badge--soft">
              {pluralize(views.progress.length, 'elemento', 'elementos')}
            </span>
          </div>
          <div className="continue-rail">
            {views.progress.map((view) => {
              const isEpisode = view.record.kind === 'episode';
              const poster = isEpisode
                ? (view.series?.cover ?? view.record.poster)
                : (view.item?.logo ?? view.record.poster);
              const title = isEpisode
                ? (view.series?.name ?? view.record.title)
                : (view.item?.name ?? view.record.title);
              const subtitle = isEpisode
                ? view.record.season !== null && view.record.episode !== null
                  ? `${formatEpisodeCode(view.record.season, view.record.episode)} · ${view.record.episodeTitle ?? view.record.subtitle}`
                  : view.record.subtitle
                : `Película · ${view.item?.groupName ?? view.record.groupName}`;
              const percent = clampPercent(view.record.positionSec, view.record.durationSec);
              return (
                <div key={view.record.id} className="continue-card-wrap" data-testid="continue-card">
                  <button
                    type="button"
                    className="continue-card"
                    onClick={() => openProgress(view)}
                    data-name={title}
                  >
                    <span className="continue-poster">
                      <LazyImage
                        src={poster}
                        alt=""
                        variant="poster"
                        fallback={
                          isEpisode ? (
                            <MonitorPlay size={28} aria-hidden="true" />
                          ) : (
                            <Clapperboard size={28} aria-hidden="true" />
                          )
                        }
                      />
                      <span className="continue-progress" aria-hidden="true">
                        <span style={{ width: `${percent}%` }} />
                      </span>
                      <span className="continue-play" aria-hidden="true">
                        <Play size={18} fill="currentColor" />
                      </span>
                    </span>
                    <span className="continue-info">
                      <span className="continue-title">{title}</span>
                      <span className="continue-subtitle">{subtitle}</span>
                      <span className="continue-meta">
                        {remainingLabel(view.record.positionSec, view.record.durationSec)}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="continue-remove"
                    onClick={() => void removeProgress(view)}
                    aria-label={`Quitar ${title} de continuar viendo`}
                    title="Quitar de continuar viendo"
                    data-testid="continue-remove"
                    data-spatial-skip="true"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="library-section" aria-labelledby="favorites-heading" data-testid="favorites-section">
        <div className="library-section-head library-section-head--wrap">
          <div>
            <p className="eyebrow">Tu selección</p>
            <h2 id="favorites-heading" className="library-title">
              Favoritos
            </h2>
          </div>
          {views.favorites.length > 0 && (
            <div className="category-chips library-filter-chips" role="group" aria-label="Filtrar favoritos">
              {FAVORITE_FILTERS.filter((option) => option.value === 'all' || counts[option.value] > 0).map(
                (option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`category-chip${filter === option.value ? ' is-active' : ''}`}
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                    data-testid={`favorites-filter-${option.value}`}
                  >
                    {option.label} <span>{formatCount(counts[option.value])}</span>
                  </button>
                ),
              )}
            </div>
          )}
        </div>

        {views.favorites.length === 0 ? (
          <p className="library-empty-inline">
            Aún no has marcado favoritos. Pulsa el corazón en cualquier canal, película o serie para
            guardarlo aquí.
          </p>
        ) : (
          <div className="favorite-groups">
            {showChannels && (
              <div className="favorite-group">
                <h3 className="library-subtitle">
                  <Tv size={16} aria-hidden="true" /> Canales <span>{formatCount(groups.channels.length)}</span>
                </h3>
                <div className="channel-grid">
                  {groups.channels.map((view) => {
                    const item = view.item!;
                    const initial = (item.name.trim()[0] ?? 'T').toUpperCase();
                    return (
                      <div key={view.record.id} className="channel-card-wrap">
                        <button
                          type="button"
                          className="channel-card"
                          onClick={() => openFavorite(view)}
                          data-testid="favorite-channel"
                          data-name={item.name}
                        >
                          <span className="channel-logo channel-logo--lg">
                            <LazyImage
                              src={item.logo}
                              alt=""
                              variant="logo"
                              fallback={<span className="channel-initial">{initial}</span>}
                            />
                          </span>
                          <span className="channel-card-name">{item.name}</span>
                          <span className="channel-card-group">{item.groupName}</span>
                        </button>
                        <FavoriteButton
                          active
                          onToggle={() => void toggleFavorite(view)}
                          labelRemove={`Quitar ${item.name} de favoritos`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {showMovies && (
              <div className="favorite-group">
                <h3 className="library-subtitle">
                  <Clapperboard size={16} aria-hidden="true" /> Películas{' '}
                  <span>{formatCount(groups.movies.length)}</span>
                </h3>
                <div className="poster-grid">
                  {groups.movies.map((view) => {
                    const item = view.item!;
                    return (
                      <div key={view.record.id} className="media-card-wrap">
                        <button
                          type="button"
                          className="media-card"
                          onClick={() => openFavorite(view)}
                          data-testid="favorite-movie"
                          data-name={item.name}
                        >
                          <span className="media-card-poster">
                            <LazyImage
                              src={item.logo}
                              alt=""
                              variant="poster"
                              fallback={<Clapperboard size={30} aria-hidden="true" />}
                            />
                          </span>
                          <span className="media-card-info">
                            <span className="media-card-title">{item.name}</span>
                            <span className="media-card-meta">
                              {[extractYearFromName(item.name), item.rating].filter(Boolean).join(' · ') ||
                                item.groupName}
                            </span>
                          </span>
                        </button>
                        <FavoriteButton
                          active
                          onToggle={() => void toggleFavorite(view)}
                          labelRemove={`Quitar ${item.name} de favoritos`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {showSeries && (
              <div className="favorite-group">
                <h3 className="library-subtitle">
                  <MonitorPlay size={16} aria-hidden="true" /> Series{' '}
                  <span>{formatCount(groups.series.length)}</span>
                </h3>
                <div className="poster-grid">
                  {groups.series.map((view) => {
                    const series = view.series!;
                    return (
                      <div key={view.record.id} className="media-card-wrap">
                        <button
                          type="button"
                          className="media-card"
                          onClick={() => openFavorite(view)}
                          data-testid="favorite-series"
                          data-name={series.name}
                        >
                          <span className="media-card-poster">
                            <LazyImage
                              src={series.cover}
                              alt=""
                              variant="poster"
                              fallback={<MonitorPlay size={30} aria-hidden="true" />}
                            />
                          </span>
                          <span className="media-card-info">
                            <span className="media-card-title">{series.name}</span>
                            <span className="media-card-meta">{seriesMeta(series)}</span>
                          </span>
                        </button>
                        <FavoriteButton
                          active
                          onToggle={() => void toggleFavorite(view)}
                          labelRemove={`Quitar ${series.name} de favoritos`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {views.history.length > 0 && (
        <section className="library-section" aria-labelledby="history-heading" data-testid="history-section">
          <div className="library-section-head">
            <div>
              <p className="eyebrow">Lo último que has puesto</p>
              <h2 id="history-heading" className="library-title">
                Historial reciente
              </h2>
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm btn--danger-text"
              onClick={() => setConfirmClear(true)}
              data-testid="history-clear"
            >
              <Trash2 size={14} aria-hidden="true" />
              Vaciar historial
            </button>
          </div>
          <ul className="history-list">
            {views.history.map((view) => {
              const isChannel = view.type === 'channel';
              const isEpisode = view.type === 'episode';
              const title = isEpisode
                ? (view.series?.name ?? view.record.title)
                : (view.item?.name ?? view.record.title);
              const poster = isEpisode
                ? (view.series?.cover ?? view.record.poster)
                : (view.item?.logo ?? view.record.poster);
              const typeLabel = isChannel ? 'Directo' : isEpisode ? 'Episodio' : 'Película';
              return (
                <li key={view.record.id} className="history-row-wrap" data-testid="history-row" data-name={title}>
                  <button type="button" className="history-row" onClick={() => openHistory(view)}>
                    <span className="history-thumb">
                      <LazyImage
                        src={poster}
                        alt=""
                        variant={isChannel ? 'logo' : 'poster'}
                        fallback={
                          isChannel ? (
                            <Tv size={18} aria-hidden="true" />
                          ) : isEpisode ? (
                            <MonitorPlay size={18} aria-hidden="true" />
                          ) : (
                            <Clapperboard size={18} aria-hidden="true" />
                          )
                        }
                      />
                    </span>
                    <span className="history-text">
                      <span className="history-title">{title}</span>
                      <span className="history-subtitle">{view.record.subtitle}</span>
                    </span>
                    <span className={`badge history-type history-type--${view.type}`}>{typeLabel}</span>
                    <span className="history-time">{formatRelativeTime(view.record.lastWatchedAt)}</span>
                    {isChannel ? (
                      <Play size={16} fill="currentColor" className="history-go" aria-hidden="true" />
                    ) : (
                      <ChevronRight size={18} className="history-go" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="history-remove"
                    onClick={() => void removeHistory(view)}
                    aria-label={`Eliminar ${title} del historial`}
                    title="Eliminar del historial"
                    data-testid="history-remove"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {confirmClear && (
        <ConfirmDialog
          title="Vaciar historial"
          message={
            <>
              <p>¿Vaciar todo el historial reciente de «{list.name}»?</p>
              <p>Tus favoritos y tu progreso de «Continuar viendo» no se modifican.</p>
            </>
          }
          confirmLabel="Vaciar historial"
          busy={clearing}
          onConfirm={() => void confirmClearHistory()}
          onCancel={() => {
            if (!clearing) setConfirmClear(false);
          }}
        />
      )}
    </div>
  );
}
