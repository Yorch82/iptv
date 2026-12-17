import { Loader2, Square } from 'lucide-react';
import { formatCount } from '../../domain/format';
import type { SyncState } from '../../state/listsStore';

interface SyncProgressPanelProps {
  state: SyncState;
  onCancel?: () => void;
}

export function SyncProgressPanel({ state, onCancel }: SyncProgressPanelProps) {
  const progress = state.progress;
  const percent = progress?.percent ?? null;
  const processed = progress?.processed;

  return (
    <div className="sync-panel" role="status" aria-live="polite" data-testid="sync-panel">
      <div className="sync-panel-head">
        <span className="sync-panel-status">
          <Loader2 size={16} className="spin" aria-hidden="true" />
          <span className="sync-panel-title">Actualizando lista</span>
        </span>
        <span className="sync-panel-percent" data-testid="sync-percent">
          {percent !== null ? `${percent}%` : 'En curso'}
        </span>
      </div>
      <div
        className={`progress-track${percent === null ? ' is-indeterminate' : ''}`}
        role="progressbar"
        aria-label="Progreso de la actualización"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
      >
        <div
          className="progress-fill"
          style={percent !== null ? { width: `${Math.max(0, Math.min(100, percent))}%` } : undefined}
        />
      </div>
      <div className="sync-panel-foot">
        <p className="sync-panel-message">
          {progress?.message ?? 'Preparando actualización…'}
          {typeof processed === 'number' && processed > 0 && (
            <span className="sync-panel-count"> · {formatCount(processed)} procesadas</span>
          )}
        </p>
        {onCancel && (
          <button
            type="button"
            className="btn btn--ghost btn--xs"
            onClick={onCancel}
            data-testid="sync-cancel"
          >
            <Square size={12} aria-hidden="true" />
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}
