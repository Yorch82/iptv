import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Clapperboard,
  Heart,
  Info,
  Play,
  RefreshCw,
  Star,
} from 'lucide-react';
import { getGroupById, getItemById } from '../../data/db/catalogQueries';
import {
  extractYearFromName,
  sourceTypeLabel,
} from '../../domain/format';
import type { CatalogItemRecord, GroupRecord, ListRecord } from '../../domain/models';
import { getDisplayHost } from '../../domain/text';
import { favoriteInputFromItem } from '../../state/libraryActions';
import { useFavoriteKeys } from '../../state/libraryHooks';
import { usePlayerStore } from '../../state/playerStore';
import { useFavoriteToggle } from '../../state/useFavoriteToggle';
import { LazyImage } from '../components/LazyImage';

interface MovieDetailProps {
  itemId: string;
  list: ListRecord;
  generation: string;
}

interface DetailState {
  loading: boolean;
  item: CatalogItemRecord | null;
  group: GroupRecord | null;
  error: string | null;
}

export function MovieDetail({ itemId, list, generation }: MovieDetailProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const openMovie = usePlayerStore((state) => state.openMovie);
  const favoriteKeys = useFavoriteKeys(list.id);
  const toggleFavorite = useFavoriteToggle(list);
  const [state, setState] = useState<DetailState>({
    loading: true,
    item: null,
    group: null,
    error: null,
  });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, item: null, group: null, error: null });
    (async () => {
      try {
        const item = await getItemById(itemId);
        if (cancelled) return;
        if (
          !item ||
          item.listId !== list.id ||
          item.generation !== generation ||
          item.kind !== 'movie'
        ) {
          setState({ loading: false, item: null, group: null, error: null });
          return;
        }
        const group = (await getGroupById(item.groupId)) ?? null;
        if (cancelled) return;
        setState({ loading: false, item, group, error: null });
      } catch {
        if (!cancelled) {
          setState({
            loading: false,
            item: null,
            group: null,
            error: 'No se pudo leer la ficha desde el catálogo local.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [itemId, list.id, generation, reloadKey]);

  const goBack = (): void => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('item');
        return next;
      },
      { replace: true },
    );
  };

  if (state.loading) {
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

  if (state.error) {
    return (
      <div className="detail-page">
        <button type="button" className="back-link" onClick={goBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Volver a Películas
        </button>
        <div className="empty-panel empty-panel--left" role="alert">
          <span className="empty-icon empty-icon--error">
            <AlertCircle size={24} aria-hidden="true" />
          </span>
          <h2 className="empty-title">No se pudo abrir la ficha</h2>
          <p className="empty-text">{state.error}</p>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setReloadKey((key) => key + 1)}>
            <RefreshCw size={15} aria-hidden="true" />
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  const item = state.item;
  if (!item) {
    return (
      <div className="detail-page" data-testid="movie-not-found">
        <button type="button" className="back-link" onClick={goBack} data-testid="movie-back">
          <ArrowLeft size={16} aria-hidden="true" />
          Volver a Películas
        </button>
        <div className="empty-panel empty-panel--left">
          <span className="empty-icon">
            <Clapperboard size={24} aria-hidden="true" />
          </span>
          <h2 className="empty-title">Película no encontrada</h2>
          <p className="empty-text">
            Este título no está en el catálogo actual. Puede que la lista se haya actualizado o que hayas
            cambiado la lista activa.
          </p>
          <button type="button" className="btn btn--primary" onClick={goBack}>
            Volver a Películas
          </button>
        </div>
      </div>
    );
  }

  const year = extractYearFromName(item.name);
  const origin = item.xtreamStreamId
    ? 'Xtream Codes'
    : item.streamUrl
      ? `Proxy local · ${getDisplayHost(item.streamUrl) || 'servidor de la lista'}`
      : null;

  const startPlayback = (): void => {
    openMovie({ list, item });
  };

  const isFavorite = favoriteKeys.has(item.stableKey);

  const goToGroup = (): void => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('item');
        if (item.groupKey) next.set('grupo', item.groupKey);
        return next;
      },
      { replace: true },
    );
  };

  return (
    <div className="detail-page" data-testid="movie-detail">
      <button type="button" className="back-link" onClick={goBack} data-testid="movie-back">
        <ArrowLeft size={16} aria-hidden="true" />
        Volver a Películas
      </button>

      <div className="detail-hero">
        <div className="detail-poster">
          <LazyImage
            src={item.logo}
            alt={`Póster de ${item.name}`}
            variant="poster"
            fallback={<Clapperboard size={44} aria-hidden="true" />}
            eager
          />
        </div>

        <div className="detail-info">
          <p className="eyebrow">Película · {item.groupName}</p>
          <h2 className="detail-title" data-testid="movie-title">
            {item.name}
          </h2>

          <div className="detail-chips">
            {year && <span className="badge">{year}</span>}
            {item.rating && (
              <span className="badge">
                <Star size={12} aria-hidden="true" />
                {item.rating}
              </span>
            )}
            {item.containerExt && <span className="badge badge--type">{item.containerExt.toUpperCase()}</span>}
            <span className="badge badge--accent">Película</span>
          </div>

          <dl className="info-list info-list--detail">
            <div>
              <dt>Grupo</dt>
              <dd>{item.groupName}</dd>
            </div>
            <div>
              <dt>Fuente</dt>
              <dd>{list.name}</dd>
            </div>
            <div>
              <dt>Tipo de lista</dt>
              <dd>{sourceTypeLabel(list.sourceType)}</dd>
            </div>
            {origin && (
              <div>
                <dt>Origen del stream</dt>
                <dd>{origin}</dd>
              </div>
            )}
          </dl>

          <div className="detail-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={startPlayback}
              data-testid="movie-play"
            >
              <Play size={17} fill="currentColor" aria-hidden="true" />
              Reproducir
            </button>
            <button
              type="button"
              className={`btn btn--secondary${isFavorite ? ' is-favorite' : ''}`}
              onClick={() => void toggleFavorite(favoriteInputFromItem(item))}
              aria-pressed={isFavorite}
              data-testid="movie-favorite"
            >
              <Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
              {isFavorite ? 'En favoritos' : 'Añadir a favoritos'}
            </button>
            <button type="button" className="btn btn--secondary" onClick={goToGroup}>
              Más de {item.groupName}
            </button>
          </div>

          <div className="detail-phase-note">
            <Info size={16} aria-hidden="true" />
            <p>
              La reproducción se abre en el reproductor integrado y usa el proxy local: HLS, MPEG-TS y
              MP4/MKV según lo admita tu navegador. «Continuar viendo» llegará en la Fase 4.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
