import { vaultService } from '../../data/vault/vaultService';
import { AppError } from '../../domain/errors';
import type { ListRecord, SecretXtream } from '../../domain/models';
import { getDisplayHost, isHttpUrl } from '../../domain/text';

export type EpgSourceKind = 'header' | 'manual' | 'xtream';

export interface EpgSource {
  kind: EpgSourceKind;
  url: string;
  host: string | null;
}

/** Valida y recorta una URL de guía XMLTV; devuelve null si está vacía o no es http(s). */
export function cleanEpgUrlInput(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (!isHttpUrl(trimmed)) {
    throw new AppError('UNKNOWN', 'La URL de la guía XMLTV debe empezar por http:// o https:// y ser válida.');
  }
  return trimmed;
}

/** Indica de dónde sale la guía de una lista (null si no tiene ninguna configurada). */
export function epgOrigin(list: Pick<ListRecord, 'sourceType' | 'sourceMeta'>): EpgSourceKind | null {
  if (list.sourceType === 'xtream') {
    return list.sourceMeta.epgUrlSource === 'manual' ? 'manual' : 'xtream';
  }
  const source = list.sourceMeta.epgUrlSource;
  return source === 'header' || source === 'manual' ? source : null;
}

/**
 * Resuelve la URL real de la guía XMLTV de una lista.
 * Lanza AppError('VAULT_LOCKED') si la fuente está cifrada y la caja fuerte está bloqueada.
 */
export function resolveEpgSource(list: ListRecord): EpgSource | null {
  const origin = epgOrigin(list);
  if (!origin) return null;

  if (origin === 'xtream') {
    if (!vaultService.isUnlocked()) throw new AppError('VAULT_LOCKED');
    if (!list.secretRef || !vaultService.hasSecret(list.secretRef)) {
      throw new AppError('UNKNOWN', 'No se pudieron leer las credenciales Xtream guardadas.');
    }
    let secret: Partial<SecretXtream> = {};
    try {
      secret = JSON.parse(vaultService.getSecret(list.secretRef)) as Partial<SecretXtream>;
    } catch {
      secret = {};
    }
    if (
      typeof secret.server !== 'string' ||
      typeof secret.username !== 'string' ||
      typeof secret.password !== 'string' ||
      !secret.server ||
      !secret.username ||
      !secret.password
    ) {
      throw new AppError('UNKNOWN', 'No se pudieron leer las credenciales Xtream guardadas.');
    }
    const base = secret.server.replace(/\/+$/, '');
    const url = `${base}/xmltv.php?username=${encodeURIComponent(secret.username)}&password=${encodeURIComponent(secret.password)}`;
    return { kind: 'xtream', url, host: list.sourceMeta.displayHost || getDisplayHost(base) || null };
  }

  if (!vaultService.isUnlocked()) throw new AppError('VAULT_LOCKED');
  if (!list.secretRef || !vaultService.hasSecret(list.secretRef)) return null;
  let parsed: { epgUrl?: unknown } = {};
  try {
    parsed = JSON.parse(vaultService.getSecret(list.secretRef)) as { epgUrl?: unknown };
  } catch {
    parsed = {};
  }
  const url = typeof parsed.epgUrl === 'string' ? cleanEpgUrlInput(parsed.epgUrl) : null;
  if (!url) return null;
  return { kind: origin, url, host: getDisplayHost(url) || null };
}
