import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { formatCount } from '../../domain/format';

interface LoadMoreSentinelProps {
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  onLoadMore: () => void;
  shown: number;
  total: number;
  /** Solo mostrar "Has visto X de Y" cuando la lista es más grande que una página. */
  showEndHint?: boolean;
}

/**
 * Carga incremental: observa un centinela al final de la cuadrícula/lista y pide la siguiente
 * página al acercarse. Mantiene un botón visible como alternativa accesible.
 */
export function LoadMoreSentinel({
  hasMore,
  loadingMore,
  error,
  onLoadMore,
  shown,
  total,
  showEndHint = false,
}: LoadMoreSentinelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onLoadMore);
  callbackRef.current = onLoadMore;

  useEffect(() => {
    if (!hasMore || loadingMore || error) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) callbackRef.current();
      },
      { rootMargin: '500px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, error]);

  if (!hasMore && !loadingMore && !error) {
    if (!showEndHint || shown === 0) return null;
    return (
      <div className="load-more" data-testid="load-more">
        <p className="load-more-end">
          Has visto {formatCount(shown)} de {formatCount(total)}
        </p>
      </div>
    );
  }

  return (
    <div ref={ref} className="load-more" data-testid="load-more">
      {error ? (
        <div className="load-more-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn--secondary btn--sm" onClick={onLoadMore}>
            Reintentar
          </button>
        </div>
      ) : loadingMore ? (
        <span className="load-more-status" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" />
          Cargando más…
        </span>
      ) : (
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={onLoadMore}
          data-testid="load-more-button"
        >
          Cargar más
        </button>
      )}
    </div>
  );
}
