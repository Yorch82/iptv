import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  Clock,
  Heart,
  Info,
  Loader2,
  LockKeyhole,
  MonitorPlay,
  Play,
  RefreshCw,
  Star,
} from 'lucide-react';
import { getEpisodesForSeries, getSeriesById } from '../../data/db/catalogQueries';
import { AppError, toAppError } from '../../domain/errors';
import {
  formatEpisodeCode,
  pluralize,
  seasonLabel,
  shortYear,
  sourceTypeLabel,
} from '../../domain/format';
import type { EpisodeRecord, ListRecord, SeriesRecord } from '../../domain/models';
import { getProxyToken } from '../../services/proxyConfig';
import { loadXtreamSeriesEpisodes } from '../../services/xtreamSeriesService';
import { favoriteInputFromSeries } from '../../state/libraryActions';
import { useFavoriteKeys } from '../../state/libraryHooks';
import { readXtreamSecret, useListsStore } from '../../state/listsStore';
import { usePlayerStore } from '../../state/playerStore';
import { useFavoriteToggle } from '../../state/useFavoriteToggle';
import { useVaultStore } from '../../state/vaultStore';
import { LazyImage } from '../components/LazyImage';

interface SeriesDetailProps {
  seriesId: string;
  list: ListRecord;
}

type EpisodesStatus = 'loading' | 'ready' | 'not-found' | 'loading-episodes' | 'cancelled' | 'error';

interface SeriesDetailState {
  status: EpisodesStatus;
  series: SeriesRecord | null;
  episodes: EpisodeRecord[];
  error: string | null;
}

function EpisodeStateCard({
  tone = 'neutral',
  icon,
  title,
  text,
  action,
  testId,
}: {
  tone?: 'neutral' | 'error';
  icon: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className={`episodes-state${tone === 'error' ? ' episodes-state--error' : ''}`}
      role={tone === 'error' ? 'alert' : 'status'}
      data-testid={testId}
    >
      <span className="episodes-state-icon">{icon}</span>
      <div className="episodes-state-body">
        <p className="episodes-state-title">{title}</p>
        <p className="episodes-state-text">{text}</p>
        {action && <div className="episodes-state-action">{action}</div>}
      </div>
    </div>
  );
}

export function SeriesDetail({ seriesId, list }: SeriesDetailProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const openEpisodes = usePlayerStore((state) => state.openEpisodes);
  const favoriteKeys = useFavoriteKeys(list.id);
  const toggleFavorite = useFavoriteToggle(list);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  const [state, setState] = useState<SeriesDetailState>({
    status: 'loading',
    series: null,
    episodes: [],
    error: null,
  });

  const listRef = useRef(list);
  listRef.current = list;
  const activeGeneration = list.activeGeneration;

  useEffect(() => {
    let cancelled = false;
    const currentList = listRef.current;

    const run = async (): Promise<void> => {
      setState({ status: 'loading', series: null, episodes: [], error: null });
      try {
        const series = await getSeriesById(seriesId);
        if (cancelled) return;
        if (
          !series ||
          series.listId !== currentList.id ||
          series.generation !== activeGeneration
        ) {
          setState({ status: 'not-found', series: null, episodes: [], error: null });
          return;
        }

        const cached = await getEpisodesForSeries(seriesId);
        if (cancelled) return;

        if (cached.length > 0 || series.xtreamSeriesId === null) {
          setState({ status: 'ready', series, episodes: cached, error: null });
          return;
        }

        // Serie Xtream sin episodios en caché: se piden a get_series_info bajo demanda.
        setState({ status: 'loading-episodes', series, episodes: [], error: null });
        try {
          await useVaultStore
            .getState()
            .ensureUnlocked(
              'Desbloquea la caja fuerte para cargar los episodios de esta serie desde tu servidor Xtream.',
            );
          if (cancelled) return;

          const secret = readXtreamSecret(currentList.secretRef);
          if (!secret) {
            throw new AppError(
              'UNKNOWN',
              'No se pudieron leer las credenciales Xtream. Edita la lista en Ajustes para volver a introducirlas.',
            );
          }

          const loaded = await loadXtreamSeriesEpisodes(currentList, seriesId, secret, {
            proxyToken: getProxyToken() || undefined,
          });
          if (cancelled) return;

          setState({ status: 'ready', series: loaded.series, episodes: loaded.episodes, error: null });
          void useListsStore.getState().reloadLists().catch(() => undefined);
        } catch (error) {
          if (cancelled) return;
          const appError = toAppError(error);
          if (appError.code === 'VAULT_CANCELLED') {
            setState({ status: 'cancelled', series, episodes: [], error: null });
          } else {
            setState({ status: 'error', series, episodes: [], error: appError.message });
          }
        }
      } catch {
        if (!cancelled) {
          setState({
            status: 'error',
            series: null,
            episodes: [],
            error: 'No se pudo leer la serie desde el catálogo local.',
          });
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
    // `listRef` evita recargar cuando cambia la identidad de la lista pero no su generación.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesId, list.id, activeGeneration, reloadKey]);

  const seasons = useMemo(
    () => Array.from(new Set(state.episodes.map((episode) => episode.season))).sort((a, b) => a - b),
    [state.episodes],
  );
  const seasonCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const episode of state.episodes) {
      counts.set(episode.season, (counts.get(episode.season) ?? 0) + 1);
    }
    return counts;
  }, [state.episodes]);

  const activeSeason =
    selectedSeason !== null && seasons.includes(selectedSeason) ? selectedSeason : (seasons[0] ?? null);
  const seasonEpisodes =
    activeSeason === null
      ? []
      : state.episodes.filter((episode) => episode.season === activeSeason);

  const goBack = (): void => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('serie');
        return next;
      },
      { replace: true },
    );
  };

  const retry = (): void => setReloadKey((key) => key + 1);

  if (state.status === 'loading') {
    return (
      <div className="detail-page" aria-busy="true">
        <span className="skeleton skeleton-back" />
        <div className="detail-hero">
          <div className="skeleton skeleton-detail-poster" />
          <div className="detail-info">
            <span className="skeleton skeleton-line skeleton-line--sm" />
            <span className="skeleton skeleton-line skeleton-line--title" />
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-line skeleton-line--md" />
          </div>
        </div>
      </div>
    );
  }

  const series = state.series;
  if (!series) {
    return (
      <div className="detail-page" data-testid="series-not-found">
        <button type="button" className="back-link" onClick={goBack} data-testid="series-back">
          <ArrowLeft size={16} aria-hidden="true" />
          Volver a Series
        </button>
        <div className="empty-panel empty-panel--left" role={state.status === 'error' ? 'alert' : undefined}>
          <span className={`empty-icon${state.status === 'error' ? ' empty-icon--error' : ''}`}>
            {state.status === 'error' ? (
              <AlertCircle size={24} aria-hidden="true" />
            ) : (
              <MonitorPlay size={24} aria-hidden="true" />
            )}
          </span>
          <h2 className="empty-title">
            {state.status === 'error' ? 'No se pudo abrir la serie' : 'Serie no encontrada'}
          </h2>
          <p className="empty-text">
            {state.error ??
              'Esta serie no está en el catálogo actual. Puede que la lista se haya actualizado o que hayas cambiado la lista activa.'}
          </p>
          <div className="empty-actions">
            {state.status === 'error' && (
              <button type="button" className="btn btn--secondary" onClick={retry}>
                <RefreshCw size={15} aria-hidden="true" />
                Reintentar
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={goBack}>
              Volver a Series
            </button>
          </div>
        </div>
      </div>
    );
  }

  const year = shortYear(series.year);
  const episodesLoaded = state.status === 'ready';
  const totalSeasons = seasons.length;
  const totalEpisodes = state.episodes.length;
  const effectiveGenres = series.genre
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 2);

  const playTarget = episodesLoaded ? (seasonEpisodes[0] ?? state.episodes[0] ?? null) : null;

  const startPlayback = (): void => {
    if (!episodesLoaded || !playTarget) return;
    openEpisodes({ list, series, episodes: state.episodes, episode: playTarget });
  };

  const playEpisode = (episode: EpisodeRecord): void => {
    openEpisodes({ list, series, episodes: state.episodes, episode });
  };

  const isFavorite = favoriteKeys.has(series.stableKey);

  return (
    <div className="detail-page" data-testid="series-detail">
      <button type="button" className="back-link" onClick={goBack} data-testid="series-back">
        <ArrowLeft size={16} aria-hidden="true" />
        Volver a Series
      </button>

      <div className="detail-hero">
        <div className="detail-poster">
          <LazyImage
            src={series.cover}
            alt={`Póster de ${series.name}`}
            variant="poster"
            fallback={<MonitorPlay size={44} aria-hidden="true" />}
            eager
          />
        </div>

        <div className="detail-info">
          <p className="eyebrow">Serie · {series.groupName}</p>
          <h2 className="detail-title" data-testid="series-title">
            {series.name}
          </h2>

          <div className="detail-chips">
            {year && <span className="badge">{year}</span>}
            {series.rating && (
              <span className="badge">
                <Star size={12} aria-hidden="true" />
                {series.rating}
              </span>
            )}
            {effectiveGenres.map((genre) => (
              <span key={genre} className="badge">
                {genre}
              </span>
            ))}
            {episodesLoaded && totalEpisodes > 0 && (
              <span className="badge">
                {totalSeasons === 1
                  ? pluralize(totalSeasons, 'temporada', 'temporadas')
                  : pluralize(totalSeasons, 'temporada', 'temporadas')}{' '}
                · {pluralize(totalEpisodes, 'episodio', 'episodios')}
              </span>
            )}
            <span className="badge badge--accent">Serie</span>
          </div>

          {series.plot && (
            <div className="detail-synopsis">
              <h3>Sinopsis</h3>
              <p>{series.plot}</p>
            </div>
          )}

          {series.cast && (
            <p className="detail-credit">
              <strong>Reparto:</strong> {series.cast}
            </p>
          )}
          {series.director && (
            <p className="detail-credit">
              <strong>Dirección:</strong> {series.director}
            </p>
          )}

          <dl className="info-list info-list--detail">
            <div>
              <dt>Grupo</dt>
              <dd>{series.groupName}</dd>
            </div>
            <div>
              <dt>Fuente</dt>
              <dd>{list.name}</dd>
            </div>
            <div>
              <dt>Tipo de lista</dt>
              <dd>{sourceTypeLabel(list.sourceType)}</dd>
            </div>
            {series.xtreamSeriesId && (
              <div>
                <dt>Episodios</dt>
                <dd>
                  {episodesLoaded
                    ? `${totalEpisodes} en caché local`
                    : 'Se cargan bajo demanda desde Xtream'}
                </dd>
              </div>
            )}
          </dl>

          <div className="detail-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={startPlayback}
              disabled={!playTarget}
              data-testid="series-play"
            >
              <Play size={17} fill="currentColor" aria-hidden="true" />
              Reproducir{playTarget ? ` ${formatEpisodeCode(playTarget.season, playTarget.episode)}` : ''}
            </button>
            <button
              type="button"
              className={`btn btn--secondary${isFavorite ? ' is-favorite' : ''}`}
              onClick={() => void toggleFavorite(favoriteInputFromSeries(series))}
              aria-pressed={isFavorite}
              data-testid="series-favorite"
            >
              <Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
              {isFavorite ? 'En favoritos' : 'Añadir a favoritos'}
            </button>
          </div>

          <div className="detail-phase-note">
            <Info size={16} aria-hidden="true" />
            <p>
              Elige una temporada y un episodio en la lista inferior. La reproducción se abre en el
              reproductor integrado con controles de audio, subtítulos y relación de aspecto.
            </p>
          </div>
        </div>
      </div>

      <section className="episodes-section" aria-labelledby="episodes-heading">
        <div className="episodes-head">
          <div>
            <p className="eyebrow">Episodios</p>
            <h3 id="episodes-heading" className="episodes-title">
              Temporadas y episodios
            </h3>
          </div>

          {episodesLoaded && seasons.length > 0 && (
            <div className="season-picker">
              <label htmlFor="season-select" className="field-label">
                Temporada
              </label>
              <div className="select-wrap select-wrap--boxed">
                <select
                  id="season-select"
                  className="select"
                  value={activeSeason ?? ''}
                  onChange={(event) => setSelectedSeason(Number(event.target.value))}
                  data-testid="season-select"
                >
                  {seasons.map((season) => {
                    const count = seasonCounts.get(season) ?? 0;
                    return (
                      <option key={season} value={season}>
                        {seasonLabel(season)} · {count} {count === 1 ? 'episodio' : 'episodios'}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown size={15} className="select-chevron" aria-hidden="true" />
              </div>
            </div>
          )}
        </div>

        {state.status === 'loading-episodes' && (
          <EpisodeStateCard
            icon={<Loader2 size={20} className="spin" aria-hidden="true" />}
            title="Cargando episodios desde tu servidor Xtream…"
            text="Se guardarán en la caché local para que la próxima vez aparezcan al instante."
            testId="episodes-loading"
          />
        )}

        {state.status === 'cancelled' && (
          <EpisodeStateCard
            icon={<LockKeyhole size={20} aria-hidden="true" />}
            title="Caja fuerte bloqueada"
            text="Desbloquea la caja fuerte para descargar los episodios de esta serie desde tu servidor Xtream."
            testId="episodes-cancelled"
            action={
              <button type="button" className="btn btn--primary btn--sm" onClick={retry} data-testid="episodes-retry">
                <LockKeyhole size={14} aria-hidden="true" />
                Cargar episodios
              </button>
            }
          />
        )}

        {state.status === 'error' && (
          <EpisodeStateCard
            tone="error"
            icon={<AlertCircle size={20} aria-hidden="true" />}
            title="No se pudieron cargar los episodios"
            text={state.error ?? 'Error desconocido al consultar el servidor Xtream.'}
            testId="episodes-error"
            action={
              <button type="button" className="btn btn--secondary btn--sm" onClick={retry} data-testid="episodes-retry">
                <RefreshCw size={14} aria-hidden="true" />
                Reintentar
              </button>
            }
          />
        )}

        {episodesLoaded && seasons.length === 0 && (
          <EpisodeStateCard
            icon={<Info size={20} aria-hidden="true" />}
            title="Esta serie no tiene episodios"
            text="La lista o el servidor no han devuelto episodios para esta serie."
            testId="episodes-empty"
          />
        )}

        {episodesLoaded && seasons.length > 0 && (
          <ul className="episode-list" data-testid="episode-list">
            {seasonEpisodes.map((episode) => (
              <li key={episode.id}>
                <button
                  type="button"
                  className="episode-row"
                  onClick={() => playEpisode(episode)}
                  data-testid="episode-row"
                  data-code={formatEpisodeCode(episode.season, episode.episode)}
                  data-title={episode.title}
                >
                  <span className="episode-code">{formatEpisodeCode(episode.season, episode.episode)}</span>
                  <span className="episode-main">
                    <span className="episode-title">{episode.title}</span>
                    {episode.plot && <span className="episode-plot">{episode.plot}</span>}
                  </span>
                  {episode.duration && (
                    <span className="episode-duration">
                      <Clock size={13} aria-hidden="true" />
                      {episode.duration}
                    </span>
                  )}
                  <span className="episode-play" aria-hidden="true">
                    <Play size={15} fill="currentColor" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
