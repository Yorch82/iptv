import { useId, useState, type FormEvent } from 'react';
import { AlertCircle, Info, Loader2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { MIN_MASTER_PASSWORD_LENGTH } from '../../data/vault/vaultService';
import { useVaultStore } from '../../state/vaultStore';
import { Modal } from '../components/Modal';
import { PasswordField } from '../components/PasswordField';

type VaultRequest = NonNullable<ReturnType<typeof useVaultStore.getState>['request']>;

export function VaultModal() {
  const request = useVaultStore((state) => state.request);
  if (!request) return null;
  return <VaultDialog key={`${request.mode}:${request.reason ?? ''}`} request={request} />;
}

function strengthOf(password: string): { score: number; label: string } {
  if (!password) return { score: 0, label: 'Sin contraseña' };
  const checks = [
    password.length >= MIN_MASTER_PASSWORD_LENGTH,
    password.length >= 12,
    /[a-z]/.test(password) && /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ];
  const score = Math.min(4, Math.max(1, checks.filter(Boolean).length - 1));
  const labels = ['Muy débil', 'Débil', 'Aceptable', 'Buena', 'Fuerte'];
  return { score, label: labels[score] ?? 'Débil' };
}

function VaultDialog({ request }: { request: VaultRequest }) {
  const busy = useVaultStore((state) => state.busy);
  const modalError = useVaultStore((state) => state.modalError);
  const setup = useVaultStore((state) => state.setup);
  const unlock = useVaultStore((state) => state.unlock);
  const closeRequest = useVaultStore((state) => state.closeRequest);
  const clearModalError = useVaultStore((state) => state.clearModalError);

  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const formId = useId();
  const isSetup = request.mode === 'setup';
  const error = localError ?? modalError;
  const strength = strengthOf(password);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    clearModalError();
    setLocalError(null);

    if (isSetup) {
      if (password.length < MIN_MASTER_PASSWORD_LENGTH) {
        setLocalError(`La contraseña maestra debe tener al menos ${MIN_MASTER_PASSWORD_LENGTH} caracteres.`);
        return;
      }
      if (password !== confirmation) {
        setLocalError('Las dos contraseñas no coinciden.');
        return;
      }
      await setup(password);
    } else {
      if (!password) {
        setLocalError('Introduce tu contraseña maestra.');
        return;
      }
      await unlock(password);
    }
  };

  return (
    <Modal
      onClose={closeRequest}
      title={isSetup ? 'Crea tu contraseña maestra' : 'Desbloquea la caja fuerte'}
      subtitle={
        isSetup
          ? 'Una sola contraseña para cifrar las URLs con token y las credenciales Xtream Codes.'
          : 'Introduce tu contraseña maestra para usar las credenciales cifradas.'
      }
      icon={isSetup ? <ShieldCheck size={21} /> : <LockKeyhole size={21} />}
      size="sm"
      layer="top"
      dismissible={!busy}
      testId="vault-modal"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={closeRequest}
            disabled={busy}
            data-testid="vault-cancel"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            className="btn btn--primary"
            disabled={busy}
            data-testid="vault-submit"
          >
            {busy && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {busy ? (isSetup ? 'Creando…' : 'Comprobando…') : isSetup ? 'Crear caja fuerte' : 'Desbloquear'}
          </button>
        </>
      }
    >
      <form id={formId} className="form-stack" onSubmit={handleSubmit} noValidate>
        {request.reason && (
          <p className="vault-reason">
            <Info size={16} aria-hidden="true" />
            <span>{request.reason}</span>
          </p>
        )}

        {error && (
          <div className="alert alert--error" role="alert" data-testid="vault-error">
            <AlertCircle size={17} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <PasswordField
          label="Contraseña maestra"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (localError) setLocalError(null);
            clearModalError();
          }}
          autoComplete={isSetup ? 'new-password' : 'current-password'}
          placeholder={isSetup ? `Mínimo ${MIN_MASTER_PASSWORD_LENGTH} caracteres` : 'Tu contraseña maestra'}
          maxLength={200}
          disabled={busy}
          data-autofocus
          data-testid="vault-password"
        />

        {isSetup && (
          <>
            <div className="strength" aria-live="polite">
              <div className="strength-bars" aria-hidden="true">
                {[0, 1, 2, 3].map((index) => (
                  <span
                    key={index}
                    className={`strength-bar${password && index < Math.max(1, strength.score) ? ` is-filled strength-bar--${strength.score}` : ''}`}
                  />
                ))}
              </div>
              <span className="strength-label">
                {password ? `Seguridad: ${strength.label}` : 'Usa 12+ caracteres con mayúsculas, números y símbolos.'}
              </span>
            </div>

            <PasswordField
              label="Repite la contraseña"
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value);
                if (localError) setLocalError(null);
              }}
              autoComplete="new-password"
              placeholder="Escríbela de nuevo"
              maxLength={200}
              disabled={busy}
              data-testid="vault-confirm"
            />

            <p className="vault-note">
              Se cifra con Argon2id + AES-256-GCM y la clave solo vive en memoria. Si olvidas la contraseña,
              no podrás recuperar las credenciales guardadas; las listas ya descargadas seguirán disponibles.
            </p>
          </>
        )}
      </form>
    </Modal>
  );
}
