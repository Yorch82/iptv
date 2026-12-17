import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  Clapperboard,
  Info,
  Loader2,
  MonitorPlay,
  Pencil,
  Tv,
} from 'lucide-react';
import { getErrorMessage } from '../../domain/errors';
import { formatCount, kindLabel } from '../../domain/format';
import type { ContentKind } from '../../domain/models';
import { canOverrideGroup } from '../../services/reclassify/groupReclassifier';
import { applyGroupOverride } from '../../services/reclassify/reclassifyService';
import { useCatalogStore, type OverrideTarget } from '../../state/catalogStore';
import { useListsStore } from '../../state/listsStore';
import { useUiStore } from '../../state/uiStore';
import { Modal } from '../components/Modal';

const KIND_PATH: Record<ContentKind, string> = {
  live: '/directo',
  movie: '/peliculas',
  series: '/series',
};

const OPTIONS: Array<{
  kind: ContentKind;
  label: string;
  description: string;
  icon: typeof Tv;
}> = [
  {
    kind: 'live',
    label: 'Directo',
    description: 'Canales en directo, con zapping y parrilla.',
    icon: Tv,
  },
  {
    kind: 'movie',
    label: 'Películas',
    description: 'Títulos individuales en la videoteca.',
    icon: Clapperboard,
  },
  {
    kind: 'series',
    description: 'Agrupado por serie → temporada → episodio.',
    label: 'Series',
    icon: MonitorPlay,
  },
];

export function GroupOverrideDialog() {
  const target = useCatalogStore((state) => state.overrideTarget);
  if (!target) return null;
  return (
    <GroupOverrideDialogInner
      key={`${target.listId}:${target.groupKey}:${target.kind}:${target.count}`}
      target={target}
    />
  );
}

function GroupOverrideDialogInner({ target }: { target: OverrideTarget }) {
  const navigate = useNavigate();
  const closeOverride = useCatalogStore((state) => state.closeOverride);
  const bumpVersion = useCatalogStore((state) => state.bumpVersion);
  const lists = useListsStore((state) => state.lists);
  const activeListId = useListsStore((state) => state.activeListId);
  const reloadLists = useListsStore((state) => state.reloadLists);
  const pushToast = useUiStore((state) => state.pushToast);

  const list = lists.find((item) => item.id === target.listId);
  const sourceType = list?.sourceType ?? 'm3u-url';
  const xtreamSeriesBlocked = sourceType === 'xtream' && target.kind === 'series';

  const [selected, setSelected] = useState<ContentKind>(target.kind);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const optionDisabled = (kind: ContentKind): boolean =>
    kind !== target.kind && !canOverrideGroup(sourceType, target.kind, kind);

  const handleApply = async (): Promise<void> => {
    if (busy || selected === target.kind || optionDisabled(selected)) return;
    setBusy(true);
    setFormError(null);
    try {
      const result = await applyGroupOverride(target.listId, target.groupKey, selected);
      bumpVersion();
      await reloadLists();
      closeOverride();

      const movedLabel =
        result.moved === 1 ? '1 elemento movido' : `${formatCount(result.moved)} elementos movidos`;
      pushToast({
        kind: 'success',
        title: 'Grupo reclasificado',
        message: `«${target.groupName}» ahora está en ${kindLabel(selected)} · ${movedLabel}.`,
      });

      if (activeListId === target.listId) {
        navigate(`${KIND_PATH[selected]}?grupo=${encodeURIComponent(target.groupKey)}`);
      }
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const note = xtreamSeriesBlocked
    ? 'Esta es una categoría de series de Xtream Codes. El servidor decide qué es una serie, así que no se puede mover a Directo ni a Películas desde aquí.'
    : sourceType === 'xtream'
      ? 'En Xtream Codes solo puedes intercambiar grupos entre Directo y Películas; las series se gestionan en el servidor. La corrección se guarda para esta lista y se aplicará en futuras actualizaciones.'
      : target.count === 1
        ? 'Se moverá 1 elemento del grupo sin volver a descargar la lista. La corrección se guarda para esta lista y se aplicará también en futuras actualizaciones.'
        : `Se moverán ${formatCount(target.count)} elementos del grupo sin volver a descargar la lista. La corrección se guarda para esta lista y se aplicará también en futuras actualizaciones.`;

  return (
    <Modal
      onClose={closeOverride}
      title="Corregir clasificación"
      subtitle={`Grupo «${target.groupName}» · ahora en ${kindLabel(target.kind)}`}
      icon={<Pencil size={20} />}
      size="md"
      layer="top"
      dismissible={!busy}
      testId="override-dialog"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={closeOverride}
            disabled={busy}
            data-testid="override-cancel"
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void handleApply()}
            disabled={busy || selected === target.kind || optionDisabled(selected)}
            data-testid="override-apply"
          >
            {busy && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {busy ? 'Reclasificando…' : 'Aplicar cambio'}
          </button>
        </>
      }
    >
      <div className="override-body">
        <div className="override-options" role="radiogroup" aria-label="Nueva categoría del grupo">
          {OPTIONS.map((option) => {
            const disabled = optionDisabled(option.kind);
            const checked = selected === option.kind;
            return (
              <button
                key={option.kind}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={disabled || busy}
                className={`override-option${checked ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`}
                onClick={() => {
                  setSelected(option.kind);
                  if (formError) setFormError(null);
                }}
                data-testid={`override-option-${option.kind}`}
              >
                <span className="override-option-icon">
                  <option.icon size={20} aria-hidden="true" />
                </span>
                <span className="override-option-text">
                  <span className="override-option-label">
                    {option.label}
                    {target.kind === option.kind && <span className="badge badge--soft">Actual</span>}
                  </span>
                  <span className="override-option-desc">
                    {disabled ? 'No disponible para esta fuente.' : option.description}
                  </span>
                </span>
                <span className="override-radio" aria-hidden="true">
                  {checked && <Check size={13} />}
                </span>
              </button>
            );
          })}
        </div>

        <p className="privacy-note" data-testid="override-note">
          {xtreamSeriesBlocked ? (
            <Info size={16} aria-hidden="true" />
          ) : (
            <AlertCircle size={16} aria-hidden="true" />
          )}
          <span>{note}</span>
        </p>

        {formError && (
          <div className="alert alert--error" role="alert" data-testid="override-error">
            <AlertCircle size={17} aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
