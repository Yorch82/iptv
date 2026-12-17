import { Heart } from 'lucide-react';
import type { MouseEvent } from 'react';

interface FavoriteButtonProps {
  active: boolean;
  onToggle: () => void;
  variant?: 'overlay' | 'row';
  labelAdd?: string;
  labelRemove?: string;
  testId?: string;
}

/** Botón de corazón para tarjetas (overlay sobre el póster) y filas (hermano del botón principal). */
export function FavoriteButton({
  active,
  onToggle,
  variant = 'overlay',
  labelAdd = 'Añadir a favoritos',
  labelRemove = 'Quitar de favoritos',
  testId = 'favorite-toggle',
}: FavoriteButtonProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    onToggle();
  };

  return (
    <button
      type="button"
      className={`fav-btn fav-btn--${variant}${active ? ' is-active' : ''}`}
      aria-pressed={active}
      aria-label={active ? labelRemove : labelAdd}
      title={active ? labelRemove : labelAdd}
      onClick={handleClick}
      data-testid={testId}
      {...(variant === 'overlay' ? { 'data-spatial-skip': 'true' } : {})}
    >
      <Heart size={17} fill={active ? 'currentColor' : 'none'} aria-hidden="true" />
    </button>
  );
}
