import type { ListErrorInfo } from './models';

export type AppErrorCode =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP'
  | 'INVALID_FORMAT'
  | 'EMPTY_LIST'
  | 'AUTH'
  | 'PROXY_UNAVAILABLE'
  | 'CANCELLED'
  | 'VAULT_LOCKED'
  | 'VAULT_WRONG_PASSWORD'
  | 'VAULT_CANCELLED'
  | 'VAULT_NOT_CONFIGURED'
  | 'VAULT_MALFORMED'
  | 'STORAGE'
  | 'UNKNOWN';

const DEFAULT_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK: 'No se pudo conectar con el servidor. Comprueba la URL y que el proxy local esté funcionando.',
  TIMEOUT: 'El servidor tardó demasiado en responder. Inténtalo de nuevo más tarde.',
  HTTP: 'El servidor respondió con un error.',
  INVALID_FORMAT: 'El contenido recibido no es una lista M3U válida.',
  EMPTY_LIST: 'La lista no contiene canales, películas ni series.',
  AUTH: 'Usuario o contraseña incorrectos, o la cuenta Xtream no está activa.',
  PROXY_UNAVAILABLE: 'No se pudo contactar con el proxy local. Arranca el servidor con «npm run dev» o «npm start».',
  CANCELLED: 'La operación se canceló.',
  VAULT_LOCKED: 'La caja fuerte está bloqueada. Desbloquéala para continuar.',
  VAULT_WRONG_PASSWORD: 'Contraseña maestra incorrecta.',
  VAULT_CANCELLED: 'Se canceló el desbloqueo de la caja fuerte.',
  VAULT_NOT_CONFIGURED: 'La caja fuerte aún no está configurada.',
  VAULT_MALFORMED: 'La caja fuerte está dañada o tiene un formato no reconocido.',
  STORAGE: 'No se pudieron guardar los datos en el almacenamiento local.',
  UNKNOWN: 'Ocurrió un error inesperado.',
};

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status?: number;

  constructor(code: AppErrorCode, message?: string, status?: number) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

/** Convierte cualquier error en AppError sin arrastrar URLs ni secretos en el mensaje. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new AppError(error.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED');
  }
  if (error instanceof TypeError) {
    return new AppError('NETWORK');
  }
  return new AppError('UNKNOWN');
}

export function errorToInfo(error: unknown, now: () => Date = () => new Date()): ListErrorInfo {
  const appError = toAppError(error);
  return {
    code: appError.code,
    message: appError.message,
    at: now().toISOString(),
  };
}

export function getErrorMessage(error: unknown): string {
  return toAppError(error).message;
}

export function isVaultCancelled(error: unknown): boolean {
  return error instanceof AppError && error.code === 'VAULT_CANCELLED';
}
