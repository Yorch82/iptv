import { Pencil } from 'lucide-react';
import { formatCount } from '../../domain/format';
import type { GroupRecord } from '../../domain/models';

interface CategoryNavProps {
  groups: GroupRecord[];
  totalCount: number;
  selectedKey: string | null;
  loading: boolean;
  onSelect: (key: string | null) => void;
  onEdit: (group: GroupRecord) => void;
}

/** Panel lateral de categorías (escritorio / TV). */
export function CategoryPanel({
  groups,
  totalCount,
  selectedKey,
  loading,
  onSelect,
  onEdit,
}: CategoryNavProps) {
  return (
    <aside className="category-panel" aria-label="Categorías">
      <div className="category-panel-head">
        <p className="eyebrow">Categorías</p>
        {!loading && <span className="category-total-groups">{formatCount(groups.length)}</span>}
      </div>

      {loading ? (
        <div className="category-skeleton" aria-hidden="true">
          {Array.from({ length: 6 }).map((_, index) => (
            <span key={index} className="skeleton skeleton-row" />
          ))}
        </div>
      ) : (
        <div className="category-list">
          <button
            type="button"
            className={`category-item${selectedKey === null ? ' is-active' : ''}`}
            onClick={() => onSelect(null)}
            aria-current={selectedKey === null ? 'true' : undefined}
            data-testid="category-all"
          >
            <span className="category-name">Todos</span>
            <span className="category-num">{formatCount(totalCount)}</span>
          </button>

          {groups.length === 0 ? (
            <p className="category-empty">Sin grupos en esta sección.</p>
          ) : (
            groups.map((group) => {
              const active = selectedKey === group.key;
              return (
                <div key={group.id} className={`category-row${active ? ' is-active' : ''}`}>
                  <button
                    type="button"
                    className="category-select"
                    onClick={() => onSelect(group.key)}
                    aria-current={active ? 'true' : undefined}
                    title={group.name}
                    data-testid="category-item"
                    data-group-key={group.key}
                  >
                    <span className="category-name">{group.name}</span>
                    <span className="category-num">{formatCount(group.count)}</span>
                  </button>
                  <button
                    type="button"
                    className="category-edit"
                    onClick={() => onEdit(group)}
                    aria-label={`Corregir clasificación de ${group.name}`}
                    title="Corregir clasificación del grupo"
                    data-testid="category-edit"
                  >
                    <Pencil size={13} aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
}

/** Chips horizontales de categorías (móvil / tableta). */
export function CategoryChips({
  groups,
  totalCount,
  selectedKey,
  loading,
  onSelect,
}: Omit<CategoryNavProps, 'onEdit'>) {
  return (
    <div className="category-chips" role="group" aria-label="Categorías">
      {loading ? (
        <>
          <span className="skeleton skeleton-chip" />
          <span className="skeleton skeleton-chip" />
          <span className="skeleton skeleton-chip" />
        </>
      ) : (
        <>
          <button
            type="button"
            className={`category-chip${selectedKey === null ? ' is-active' : ''}`}
            onClick={() => onSelect(null)}
            aria-pressed={selectedKey === null}
            data-testid="category-chip-all"
          >
            Todos <span>{formatCount(totalCount)}</span>
          </button>
          {groups.map((group) => {
            const active = selectedKey === group.key;
            return (
              <button
                key={group.id}
                type="button"
                className={`category-chip${active ? ' is-active' : ''}`}
                onClick={() => onSelect(group.key)}
                aria-pressed={active}
                data-testid="category-chip"
                data-group-key={group.key}
              >
                <span className="category-chip-name">{group.name}</span>
                <span>{formatCount(group.count)}</span>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}
