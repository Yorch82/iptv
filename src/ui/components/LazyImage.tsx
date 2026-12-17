import { useState, type ReactNode } from 'react';

export type LazyImageVariant = 'poster' | 'logo' | 'backdrop';

interface LazyImageProps {
  src: string | null | undefined;
  alt: string;
  variant?: LazyImageVariant;
  fallback?: ReactNode;
  className?: string;
  /** true para imágenes críticas above-the-fold (fichas); false usa carga diferida nativa. */
  eager?: boolean;
}

/**
 * Imagen con carga diferida nativa, placeholder mientras carga y fallback si falla o no hay URL.
 * El estado se asocia a la URL concreta: si la imagen ya estaba en caché y carga antes de que
 * se ejecuten los efectos, no se pierde el evento de carga.
 */
export function LazyImage({
  src,
  alt,
  variant = 'poster',
  fallback,
  className = '',
  eager = false,
}: LazyImageProps) {
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const status: 'loading' | 'loaded' | 'error' = !cleanSrc
    ? 'error'
    : loadedSrc === cleanSrc
      ? 'loaded'
      : failedSrc === cleanSrc
        ? 'error'
        : 'loading';

  return (
    <div
      className={`lazy-image lazy-image--${variant} lazy-image--${status}${className ? ` ${className}` : ''}`}
    >
      <div className="lazy-image-fallback" aria-hidden="true">
        {fallback}
      </div>
      {cleanSrc && (
        <img
          key={cleanSrc}
          src={cleanSrc}
          alt={alt}
          className="lazy-image-img"
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={() => {
            setFailedSrc(null);
            setLoadedSrc(cleanSrc);
          }}
          onError={() => {
            setLoadedSrc(null);
            setFailedSrc(cleanSrc);
          }}
        />
      )}
    </div>
  );
}
