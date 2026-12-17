import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useUiStore, type Toast } from '../../state/uiStore';

function ToastIcon({ kind }: { kind: Toast['kind'] }) {
  if (kind === 'success') return <CheckCircle2 size={19} aria-hidden="true" />;
  if (kind === 'error') return <AlertCircle size={19} aria-hidden="true" />;
  return <Info size={19} aria-hidden="true" />;
}

export function Toasts() {
  const toasts = useUiStore((state) => state.toasts);
  const dismissToast = useUiStore((state) => state.dismissToast);

  return (
    <div className="toast-viewport" aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast toast--${toast.kind}`}
          role={toast.kind === 'error' ? 'alert' : 'status'}
          data-testid="toast"
        >
          <span className="toast-icon">
            <ToastIcon kind={toast.kind} />
          </span>
          <div className="toast-content">
            <p className="toast-title">{toast.title}</p>
            {toast.message && <p className="toast-message">{toast.message}</p>}
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={() => dismissToast(toast.id)}
            aria-label="Cerrar notificación"
          >
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
