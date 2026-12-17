/** Utilidades de seguridad y redacción para el proxy local. */

/** Limpia un valor de cabecera (sin CR/LF/NUL) y lo recorta a una longitud máxima. */
export function sanitizeHeaderValue(value: string | undefined | null, maxLength = 512): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/[\r\n\0]/g, ' ').trim().slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : undefined;
}

/** Solo se aceptan URLs absolutas http(s) como destino del proxy. */
export function isHttpUrlString(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Comprueba que una IP sea loopback (para decidir si avisar por exposición en LAN). */
export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/**
 * Línea de log segura: solo método, ruta sin query, estado y duración.
 * Nunca incluye la URL de destino, tokens, credenciales ni cabeceras.
 */
export function formatAccessLog(method: string, pathOnly: string, status: number, durationMs: number): string {
  const safePath = pathOnly.split('?')[0] ?? '/';
  return `${method.toUpperCase()} ${safePath} ${status} ${durationMs}ms`;
}
