import {
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  CalendarClock,
  FileCheck2,
  FileUp,
  Link2,
  ListPlus,
  Loader2,
  LockKeyhole,
  PencilLine,
  Server,
  UploadCloud,
} from 'lucide-react';
import { normalizeServerUrl } from '../../data/sources/xtreamClient';
import {
  getErrorMessage,
  isVaultCancelled,
} from '../../domain/errors';
import type { SourceType } from '../../domain/models';
import { formatBytes, isHttpUrl } from '../../domain/text';
import { useDialogStore, type ListFormRequest } from '../../state/dialogStore';
import {
  readEpgSecret,
  readUrlSecret,
  readXtreamSecret,
  useListsStore,
} from '../../state/listsStore';
import { useVaultStore } from '../../state/vaultStore';
import { Modal } from '../components/Modal';
import { PasswordField } from '../components/PasswordField';

const MAX_FILE_BYTES = 300 * 1024 * 1024;

const TAB_DEFS: Array<{ id: SourceType; label: string; icon: ReactNode; hint: string }> = [
  {
    id: 'm3u-url',
    label: 'URL',
    icon: <Link2 size={16} aria-hidden="true" />,
    hint: 'Descarga una lista M3U/M3U8 desde una URL http(s). Se guarda cifrada en la caja fuerte.',
  },
  {
    id: 'm3u-file',
    label: 'Archivo local',
    icon: <FileUp size={16} aria-hidden="true" />,
    hint: 'Analiza un archivo .m3u o .m3u8 de tu dispositivo. No se sube a ningún servidor.',
  },
  {
    id: 'xtream',
    label: 'Xtream Codes',
    icon: <Server size={16} aria-hidden="true" />,
    hint: 'Conecta con tu servidor Xtream Codes. Las credenciales se guardan cifradas.',
  },
];

export function ListFormModal() {
  const request = useDialogStore((state) => state.listForm);
  if (!request) return null;
  const key = request.mode === 'edit' ? `edit:${request.listId}` : `add:${request.initialTab ?? 'url'}`;
  return <ListFormDialog key={key} request={request} />;
}

function ListFormDialog({ request }: { request: ListFormRequest }) {
  const close = useDialogStore((state) => state.closeListForm);
  const lists = useListsStore((state) => state.lists);
  const createUrlList = useListsStore((state) => state.createUrlList);
  const createFileList = useListsStore((state) => state.createFileList);
  const createXtreamList = useListsStore((state) => state.createXtreamList);
  const updateUrlList = useListsStore((state) => state.updateUrlList);
  const updateXtreamList = useListsStore((state) => state.updateXtreamList);
  const updateFileList = useListsStore((state) => state.updateFileList);

  const editListId = request.mode === 'edit' ? request.listId : null;
  const initialList = editListId ? lists.find((item) => item.id === editListId) : undefined;
  const isEdit = editListId !== null;
  const isFileEdit = isEdit && initialList?.sourceType === 'm3u-file';

  const [tab, setTab] = useState<SourceType>(
    request.mode === 'edit'
      ? (initialList?.sourceType ?? 'm3u-url')
      : (request.initialTab ?? 'm3u-url'),
  );
  const [name, setName] = useState(initialList?.name ?? '');
  const [url, setUrl] = useState('');
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [epgUrl, setEpgUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [loadingSecret, setLoadingSecret] = useState(
    isEdit &&
      initialList !== undefined &&
      (initialList.sourceType !== 'm3u-file' || Boolean(initialList.sourceMeta.epgUrlSource)),
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const nameTouched = useRef(isEdit);
  const epgTouched = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const urlId = `${baseId}-url`;
  const serverId = `${baseId}-server`;
  const userInputId = `${baseId}-username`;
  const fileId = `${baseId}-file`;
  const epgId = `${baseId}-epg`;
  const hintId = `${baseId}-hint`;

  // En modo edición (URL/Xtream) se piden los secretos descifrados una sola vez al abrir.
  useEffect(() => {
    if (!editListId) return;
    const list = useListsStore.getState().lists.find((item) => item.id === editListId);
    if (!list) {
      close();
      return;
    }
    if (list.sourceType === 'm3u-file' && !list.sourceMeta.epgUrlSource) {
      setLoadingSecret(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        await useVaultStore
          .getState()
          .ensureUnlocked(
            list.sourceType === 'm3u-file'
              ? 'Desbloquea la caja fuerte para editar la guía XMLTV de esta lista.'
              : 'Desbloquea la caja fuerte para editar las credenciales de esta lista.',
          );
        if (cancelled) return;

        if (list.sourceType === 'm3u-url') {
          const value = readUrlSecret(list.secretRef);
          setUrl(value ?? '');
          setEpgUrl(readEpgSecret(list.secretRef) ?? '');
          if (!value) {
            setFormError('No se encontró la URL guardada. Introdúcela de nuevo para cifrarla.');
          }
        } else if (list.sourceType === 'xtream') {
          const secret = readXtreamSecret(list.secretRef);
          if (secret) {
            setServer(secret.server);
            setUsername(secret.username);
            setPassword(secret.password);
          } else {
            setFormError('No se encontraron las credenciales guardadas. Introdúcelas de nuevo.');
          }
          setEpgUrl(readEpgSecret(list.secretRef) ?? '');
        } else {
          setEpgUrl(readEpgSecret(list.secretRef) ?? '');
        }
      } catch (error) {
        if (cancelled) return;
        if (isVaultCancelled(error)) {
          close();
          return;
        }
        setFormError(getErrorMessage(error));
      } finally {
        if (!cancelled) setLoadingSecret(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [editListId, close]);

  const activeTabDef = TAB_DEFS.find((def) => def.id === tab) ?? TAB_DEFS[0]!;

  const handleTabChange = (nextTab: SourceType): void => {
    if (submitting) return;
    setTab(nextTab);
    setFormError(null);
  };

  const pickFile = (nextFile: File | null | undefined): void => {
    if (!nextFile) return;
    const lower = nextFile.name.toLowerCase();
    if (!/\.(m3u8?|txt)$/.test(lower)) {
      setFormError('Selecciona un archivo con extensión .m3u o .m3u8 (también se admite .txt con formato M3U).');
      return;
    }
    if (nextFile.size === 0) {
      setFormError('El archivo está vacío. Elige una lista M3U con contenido.');
      return;
    }
    if (nextFile.size > MAX_FILE_BYTES) {
      setFormError('El archivo supera los 300 MB. Divide la lista o usa una URL.');
      return;
    }
    setFormError(null);
    setFile(nextFile);
    if (!nameTouched.current) {
      setName(nextFile.name.replace(/\.(m3u8?|txt)$/i, '') || nextFile.name);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragOver(false);
    if (submitting) return;
    pickFile(event.dataTransfer.files?.[0]);
  };

  const validateCommon = (): boolean => {
    if (epgUrl.trim() && !isHttpUrl(epgUrl)) {
      setFormError('La URL de la guía XMLTV debe empezar por http:// o https:// y ser válida.');
      return false;
    }
    if (tab === 'm3u-url') {
      if (!url.trim()) {
        setFormError('Introduce la URL de la lista M3U.');
        return false;
      }
      if (!isHttpUrl(url)) {
        setFormError('La URL debe empezar por http:// o https:// y ser válida.');
        return false;
      }
    } else if (tab === 'm3u-file') {
      if (!isEdit && !file) {
        setFormError('Selecciona un archivo .m3u o .m3u8.');
        return false;
      }
      if (isEdit && !name.trim()) {
        setFormError('El nombre de la lista no puede estar vacío.');
        return false;
      }
    } else {
      if (!server.trim()) {
        setFormError('Introduce la URL del servidor Xtream Codes.');
        return false;
      }
      try {
        normalizeServerUrl(server);
      } catch (error) {
        setFormError(getErrorMessage(error));
        return false;
      }
      if (!username.trim()) {
        setFormError('Introduce el usuario de Xtream Codes.');
        return false;
      }
      if (!password) {
        setFormError('Introduce la contraseña de Xtream Codes.');
        return false;
      }
    }
    return true;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting || loadingSecret) return;
    setFormError(null);
    if (!validateCommon()) return;

    setSubmitting(true);
    // Al editar, una guía que el usuario no ha tocado se conserva tal cual (incluida la detectada en la M3U).
    const epgUpdate = epgTouched.current ? epgUrl : undefined;
    const epgCreate = epgUrl.trim() ? epgUrl : undefined;
    try {
      if (request.mode === 'edit') {
        if (!editListId) {
          close();
          return;
        }
        if (initialList?.sourceType === 'm3u-url') {
          await updateUrlList(editListId, { name, url, epgUrl: epgUpdate });
        } else if (initialList?.sourceType === 'xtream') {
          await updateXtreamList(editListId, { name, server, username, password, epgUrl: epgUpdate });
        } else {
          await updateFileList(editListId, { name, epgUrl: epgUpdate });
        }
      } else if (tab === 'm3u-url') {
        await createUrlList({ name, url, epgUrl: epgCreate });
      } else if (tab === 'm3u-file') {
        if (!file) return;
        await createFileList({ name, file, epgUrl: epgCreate });
      } else {
        await createXtreamList({ name, server, username, password, epgUrl: epgCreate });
      }
      close();
    } catch (error) {
      if (!isVaultCancelled(error)) setFormError(getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const busy = submitting || loadingSecret;
  const submitLabel = isEdit ? 'Guardar cambios' : 'Añadir y cargar';

  const namePlaceholder =
    tab === 'm3u-url'
      ? 'Se usará el host de la URL'
      : tab === 'm3u-file'
        ? 'Se usará el nombre del archivo'
        : 'Se usará el host del servidor';

  return (
    <Modal
      onClose={close}
      title={isEdit ? 'Editar lista' : 'Añadir una lista'}
      subtitle={
        isEdit
          ? isFileEdit
            ? 'Cambia el nombre o la guía XMLTV de esta lista local.'
            : 'Actualiza el nombre, la fuente o la guía XMLTV. Si cambias la fuente, se volverá a cargar.'
          : 'Solo se reproduce lo que tú aportas: Butaca no incluye canales ni contenido.'
      }
      icon={isEdit ? <PencilLine size={20} /> : <ListPlus size={20} />}
      size="md"
      dismissible={!submitting}
      testId="list-form-modal"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={close}
            disabled={submitting}
            data-testid="list-form-cancel"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form={`${baseId}-form`}
            className="btn btn--primary"
            disabled={busy}
            data-testid="list-form-submit"
          >
            {submitting && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {submitting ? 'Guardando…' : submitLabel}
          </button>
        </>
      }
    >
      <form id={`${baseId}-form`} className="form-stack" onSubmit={handleSubmit} noValidate>
        {!isEdit && (
          <div className="source-tabs" role="tablist" aria-label="Tipo de fuente">
            {TAB_DEFS.map((def) => (
              <button
                key={def.id}
                type="button"
                role="tab"
                aria-selected={tab === def.id}
                aria-controls={`${baseId}-panel`}
                className={`source-tab${tab === def.id ? ' is-active' : ''}`}
                onClick={() => handleTabChange(def.id)}
                data-testid={`tab-${def.id}`}
              >
                {def.icon}
                <span>{def.label}</span>
              </button>
            ))}
          </div>
        )}

        <p id={hintId} className="source-hint">
          {isEdit && isFileEdit
            ? 'Para sustituir el archivo, usa el botón «Actualizar» de la lista en Ajustes.'
            : activeTabDef.hint}
        </p>

        {loadingSecret ? (
          <div className="form-loading" role="status">
            <Loader2 size={20} className="spin" aria-hidden="true" />
            <span>Leyendo credenciales cifradas…</span>
          </div>
        ) : (
          <div id={`${baseId}-panel`} role="tabpanel" className="form-fields">
            <div className="field">
              <label htmlFor={nameId} className="field-label">
                Nombre de la lista <span className="field-optional">(opcional)</span>
              </label>
              <input
                id={nameId}
                type="text"
                className="input"
                value={name}
                onChange={(event) => {
                  nameTouched.current = true;
                  setName(event.target.value);
                }}
                placeholder={namePlaceholder}
                maxLength={80}
                autoComplete="off"
                disabled={submitting}
                data-testid="list-name-input"
              />
            </div>

            {tab === 'm3u-url' && (
              <>
                <div className="field">
                  <label htmlFor={urlId} className="field-label">
                    URL de la lista
                  </label>
                  <div className="input-with-icon">
                    <Link2 size={17} aria-hidden="true" className="input-icon" />
                    <input
                      id={urlId}
                      type="url"
                      inputMode="url"
                      className="input input--with-icon"
                      value={url}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="https://ejemplo.com/lista.m3u"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={submitting}
                      data-testid="list-url-input"
                    />
                  </div>
                </div>
                <p className="privacy-note">
                  <LockKeyhole size={15} aria-hidden="true" />
                  <span>
                    La URL se guarda cifrada en la caja fuerte local porque puede incluir tokens de acceso.
                    La descarga se hace a través de tu proxy local para evitar problemas de CORS.
                  </span>
                </p>
              </>
            )}

            {tab === 'm3u-file' && !isEdit && (
              <div
                className={`dropzone${dragOver ? ' is-dragover' : ''}${file ? ' has-file' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!submitting) setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                data-testid="list-dropzone"
              >
                <input
                  ref={fileInputRef}
                  id={fileId}
                  type="file"
                  accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain"
                  className="sr-only"
                  onChange={(event) => {
                    pickFile(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                  disabled={submitting}
                  data-testid="list-file-input"
                />
                {file ? (
                  <div className="dropzone-file">
                    <span className="dropzone-file-icon">
                      <FileCheck2 size={22} aria-hidden="true" />
                    </span>
                    <div className="dropzone-file-text">
                      <p className="dropzone-name">{file.name}</p>
                      <p className="dropzone-meta">{formatBytes(file.size)} · listo para analizar</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={submitting}
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <div className="dropzone-empty">
                    <span className="dropzone-icon">
                      <UploadCloud size={24} aria-hidden="true" />
                    </span>
                    <p className="dropzone-title">Arrastra tu lista M3U aquí</p>
                    <p className="dropzone-hint">o elige un archivo de tu dispositivo</p>
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={submitting}
                      data-testid="list-file-pick"
                    >
                      Seleccionar archivo
                    </button>
                    <p className="dropzone-formats">.m3u / .m3u8 · hasta 300 MB</p>
                  </div>
                )}
              </div>
            )}

            {tab === 'xtream' && (
              <>
                <div className="field">
                  <label htmlFor={serverId} className="field-label">
                    Servidor
                  </label>
                  <div className="input-with-icon">
                    <Server size={17} aria-hidden="true" className="input-icon" />
                    <input
                      id={serverId}
                      type="text"
                      inputMode="url"
                      className="input input--with-icon"
                      value={server}
                      onChange={(event) => {
                        setServer(event.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="http://mi-servidor.com:8080"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={submitting}
                      data-testid="list-xtream-server"
                    />
                  </div>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor={userInputId} className="field-label">
                      Usuario
                    </label>
                    <input
                      id={userInputId}
                      type="text"
                      className="input"
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Tu usuario"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={submitting}
                      data-testid="list-xtream-username"
                    />
                  </div>
                  <PasswordField
                    label="Contraseña"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="Tu contraseña"
                    autoComplete="off"
                    disabled={submitting}
                    data-testid="list-xtream-password"
                  />
                </div>
                <p className="privacy-note">
                  <LockKeyhole size={15} aria-hidden="true" />
                  <span>
                    Servidor, usuario y contraseña se cifran en la caja fuerte local. Nunca se escriben en
                    registros ni se envían a servidores distintos del tuyo.
                  </span>
                </p>
              </>
            )}

            <div className="field">
              <label htmlFor={epgId} className="field-label">
                Guía XMLTV <span className="field-optional">(opcional)</span>
              </label>
              <div className="input-with-icon">
                <CalendarClock size={17} aria-hidden="true" className="input-icon" />
                <input
                  id={epgId}
                  type="url"
                  inputMode="url"
                  className="input input--with-icon"
                  value={epgUrl}
                  onChange={(event) => {
                    epgTouched.current = true;
                    setEpgUrl(event.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="https://ejemplo.com/guia.xml"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting || loadingSecret}
                  data-testid="list-epg-input"
                />
              </div>
              <p className="field-hint">
                Déjalo vacío para detectarla en la cabecera de tu M3U (x-tvg-url) o usar la guía de
                Xtream. Si contiene tokens se guarda cifrada en la caja fuerte.
              </p>
            </div>

            {formError && (
              <div className="alert alert--error" role="alert" data-testid="list-form-error">
                <AlertCircle size={17} aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
