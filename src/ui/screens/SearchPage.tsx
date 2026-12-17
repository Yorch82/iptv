import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  Clapperboard,
  Loader2,
  MonitorPlay,
  Play,
  RefreshCw,
  Search,
  Tv,
  X,
} from 'lucide-react';
import { getItemById } from '../../data/db/catalogQueries';
import { formatCount, pluralize } from '../../domain/format';
import type { ListRecord } from '../../domain/models';
import type { SearchFilter, SearchResultItem } from '../../services/search/searchTypes';
import { usePlayerStore } from '../../state/playerStore';
import { useUiStore } from '../../state/uiStore';
import { useCatalogSearch } from '../../state/useCatalogSearch';
import { CatalogShell } from '../catalog/CatalogShell';
import { LazyImage } from '../components/LazyImage';

const PAGE_LIMIT = 60;

const FILTERS: Array<{ value: SearchFilter; label: string; countKey: 'all' | 'live' | 'movie' | 'series' }> = [
  { value: 'all', label: 'Todo', countKey: 'all' },
  { value: 'live', label: 'Directo', countKey: 'live' },
  { value: 'movie', label: 'Películas', countKey: 'movie' },
  { value: 'series', label: 'Series', countKey: 'series' },
];

const TYPE_LABEL: Record<SearchResultItem['type'], string> = {
  channel: 'Directo',
  movie: 'Película',
  series: 'Serie',
};

function parseFilter(value: string | null): SearchFilter {
  return value === 'live' || value === 'movie' || value === 'series' ? value : 'all';
}

export function SearchPage() {
  return (
    <CatalogShell
      kind="movie"
      eyebrow="Buscador"
      title="Busca en todo tu catálogo"
      subtitle="Canales, películas y series de tu lista activa, con resultados al instante."
    >
      {({ list, generation }) => <SearchExperience list={list} generation={generation} />}
    </CatalogShell>
  );
}

function SearchExperience({ list, generation }: { list: ListRecord; generation: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const openLive = usePlayerStore((state) => state.openLive);
  const pushToast = useUiStore((state) => state.pushToast);

  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const [filter, setFilter] = useState<SearchFilter>(() => parseFilter(searchParams.get('tipo')));
  const [limit, setLimit] = useState(PAGE_LIMIT);
  const inputRef = useRef<HTMLInputElement>(null);

  const search = useCatalogSearch(list.id, generation, query, filter, limit);
  const normalizedQuery = query.trim();

  useEffect(() => {
    setLimit(PAGE_LIMIT);
  }, [query, filter]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Mantiene la consulta en la URL para poder volver atrás o compartir la búsqueda.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const clean = query.trim();
          if (clean) next.set('q', clean);
          else next.delete('q');
          if (filter !== 'all') next.set('tipo', filter);
          else next.delete('tipo');
          return next;
        },
        { replace: true },
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, filter, setSearchParams]);

  const openResult = async (item: SearchResultItem): Promise<void> => {
    if (item.type === 'channel') {
      try {
        const record = await getItemById(item.id);
        if (!record) throw new Error('missing');
        openLive({ list, groupId: null, groupName: 'Todos los canales', item: record });
      } catch {
        pushToast({
          kind: 'error',
          title: 'Canal no disponible',
          message: 'Actualiza la lista e inténtalo de nuevo.',
        });
      }
      return;
    }
    if (item.type === 'movie') {
      navigate(`/peliculas?item=${encodeURIComponent(item.id)}`);
    } else {
      navigate(`/series?serie=${encodeURIComponent(item.id)}`);
    }
  };

  const totals: Record<'all' | 'live' | 'movie' | 'series', number> = normalizedQuery
    ? search.counts
    : {
        all: list.counts.live + list.counts.movies + list.counts.series,
        live: list.counts.live,
        movie: list.counts.movies,
        series: list.counts.series,
      };

  return (
    <div className="search-experience" data-testid="search-experience">
      <div className="search-box">
        <Search size={21} className="search-box-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="search-input"
          placeholder="Buscar canales, películas o series…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault();
              setQuery('');
            }
          }}
          aria-label="Buscar en el catálogo"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          data-testid="search-input"
        />
        {search.searching && normalizedQuery && (
          <Loader2 size={18} className="spin search-box-spinner" aria-hidden="true" />
        )}
        {query && (
          <button
            type="button"
            className="icon-btn search-clear"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label="Limpiar búsqueda"
            data-testid="search-clear"
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="search-meta-row">
        <div className="search-filters" role="group" aria-label="Filtrar resultados por tipo">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`category-chip${filter === item.value ? ' is-active' : ''}`}
              aria-pressed={filter === item.value}
              onClick={() => setFilter(item.value)}
              data-testid={`search-filter-${item.value}`}
            >
              {item.label}
              <span>{formatCount(totals[item.countKey])}</span>
            </button>
          ))}
        </div>
        {search.ready && (
          <p className="search-index-note" data-testid="search-index-note">
            Índice: {formatCount(search.indexedCount)} elementos
            {search.indexTookMs !== null ? ` · ${formatCount(search.indexTookMs)} ms` : ''}
            {normalizedQuery && search.searchTookMs !== null
              ? ` · consulta: ${search.searchTookMs.toLocaleString('es-ES')} ms`
              : ''}
          </p>
        )}
      </div>

      {search.indexError ? (
        <div className="empty-panel empty-panel--compact" role="alert">
          <span className="empty-icon empty-icon--error">
            <Search size={22} aria-hidden="true" />
          </span>
          <h2 className="empty-title">No se pudo preparar el buscador</h2>
          <p className="empty-text">{search.indexError}</p>
          <button type="button" className="btn btn--secondary btn--sm" onClick={search.retry}>
            <RefreshCw size={15} aria-hidden="true" />
            Reintentar
          </button>
        </div>
      ) : search.indexing && !search.ready ? (
        <div className="empty-panel empty-panel--compact" role="status" data-testid="search-indexing">
          <span className="empty-icon">
            <Loader2 size={22} className="spin" aria-hidden="true" />
          </span>
          <h2 className="empty-title">Preparando el índice de búsqueda…</h2>
          <p className="empty-text">
            Indexando canales, películas y series de «{list.name}». En listas muy grandes puede tardar
            unos segundos; la interfaz sigue disponible.
          </p>
        </div>
      ) : !normalizedQuery ? (
        <div className="empty-panel empty-panel--compact search-idle" data-testid="search-idle">
          <span className="empty-icon">
            <Search size={24} aria-hidden="true" />
          </span>
          <h2 className="empty-title">¿Qué quieres ver?</h2>
          <p className="empty-text">
            Escribe el nombre de un canal, una película o una serie. Los resultados aparecen mientras
            escribes y puedes filtrar por Directo, Películas o Series.
          </p>
        </div>
      ) : search.searching && search.items.length === 0 ? (
        <div className="empty-panel empty-panel--compact" role="status">
          <span className="empty-icon">
            <Loader2 size={22} className="spin" aria-hidden="true" />
          </span>
          <h2 className="empty-title">Buscando «{normalizedQuery}»…</h2>
        </div>
      ) : search.items.length === 0 ? (
        <div className="empty-panel empty-panel--compact" data-testid="search-empty">
          <span className="empty-icon">
            <Search size={22} aria-hidden="true" />
          </span>
          <h2 className="empty-title">Sin resultados para «{normalizedQuery}»</h2>
          <p className="empty-text">
            Prueba con otra palabra, revisa la ortografía o cambia el filtro de tipo.
          </p>
        </div>
      ) : (
        <>
          <div className="search-results-head">
            <p className="search-results-count" data-testid="search-results-count">
              {search.total === 0
                ? 'Sin resultados'
                : search.items.length < search.total
                  ? `Mostrando ${formatCount(search.items.length)} de ${formatCount(search.total)} ${search.total === 1 ? 'resultado' : 'resultados'}`
                  : pluralize(search.total, 'resultado', 'resultados')}
            </p>
          </div>
          <ul className="search-results" data-testid="search-results">
            {search.items.map((item) => (
              <li key={`${item.type}:${item.id}`}>
                <button
                  type="button"
                  className="search-result"
                  onClick={() => void openResult(item)}
                  data-testid="search-result"
                  data-type={item.type}
                  data-name={item.name}
                >
                  <span className={`search-result-thumb search-result-thumb--${item.type}`}>
                    <LazyImage
                      src={item.logo}
                      alt=""
                      variant={item.type === 'channel' ? 'logo' : 'poster'}
                      fallback={
                        item.type === 'channel' ? (
                          <Tv size={22} aria-hidden="true" />
                        ) : item.type === 'movie' ? (
                          <Clapperboard size={22} aria-hidden="true" />
                        ) : (
                          <MonitorPlay size={22} aria-hidden="true" />
                        )
                      }
                    />
                  </span>
                  <span className="search-result-text">
                    <span className="search-result-name">{item.name}</span>
                    <span className="search-result-meta">{item.meta}</span>
                  </span>
                  <span className={`badge search-type-badge search-type-badge--${item.type}`}>
                    {TYPE_LABEL[item.type]}
                  </span>
                  {item.type === 'channel' ? (
                    <Play size={16} fill="currentColor" className="search-result-go" aria-hidden="true" />
                  ) : (
                    <ChevronRight size={18} className="search-result-go" aria-hidden="true" />
                  )}
                </button>
              </li>
            ))}
          </ul>
          {search.items.length < search.total && (
            <div className="load-more">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setLimit((value) => value + PAGE_LIMIT)}
                data-testid="search-load-more"
              >
                Mostrar más resultados
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
