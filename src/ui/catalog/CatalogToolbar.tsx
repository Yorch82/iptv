import { LayoutGrid, List as ListIcon, Pencil } from 'lucide-react';
import type { GroupRecord } from '../../domain/models';
import type { CatalogViewMode } from '../../state/catalogStore';

interface CatalogToolbarProps {
  title: string;
  countLabel: string;
  viewMode: CatalogViewMode;
  onViewMode: (mode: CatalogViewMode) => void;
  selectedGroup: GroupRecord | null;
  onOverride?: () => void;
}

export function CatalogToolbar({
  title,
  countLabel,
  viewMode,
  onViewMode,
  selectedGroup,
  onOverride,
}: CatalogToolbarProps) {
  return (
    <div className="catalog-toolbar">
      <div className="catalog-results-heading">
        <h2 className="catalog-results-title" data-testid="results-title">
          {title}
        </h2>
        <span className="catalog-results-count" data-testid="results-count">
          {countLabel}
        </span>
        {selectedGroup && onOverride && (
          <button
            type="button"
            className="btn btn--ghost btn--sm toolbar-override"
            onClick={onOverride}
            data-testid="toolbar-override"
          >
            <Pencil size={14} aria-hidden="true" />
            Corregir clasificación
          </button>
        )}
      </div>
      <div className="view-toggle" role="group" aria-label="Modo de vista">
        <button
          type="button"
          className={`view-toggle-btn${viewMode === 'grid' ? ' is-active' : ''}`}
          aria-pressed={viewMode === 'grid'}
          aria-label="Vista de cuadrícula"
          title="Cuadrícula"
          onClick={() => onViewMode('grid')}
          data-testid="view-grid"
        >
          <LayoutGrid size={17} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`view-toggle-btn${viewMode === 'list' ? ' is-active' : ''}`}
          aria-pressed={viewMode === 'list'}
          aria-label="Vista de lista"
          title="Lista"
          onClick={() => onViewMode('list')}
          data-testid="view-list"
        >
          <ListIcon size={17} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
