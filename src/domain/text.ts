/** Utilidades de texto puras, compartidas por parser, clasificador, búsqueda y UI. */

/** Minúsculas, sin diacríticos y con espacios colapsados. */
export function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Clave estable para grupos: minúsculas, sin diacríticos, solo letras/números separados por guion. */
export function normalizeKey(input: string): string {
  const key = normalizeText(input)
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return key || 'sin-grupo';
}

/** Recorta y colapsa espacios. */
export function cleanSpaces(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/**
 * Devuelve solo el host (sin usuario, contraseña, ruta ni query) para mostrar en la UI.
 * No lanza nunca: si la URL no es válida devuelve cadena vacía.
 */
export function getDisplayHost(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.host || '';
  } catch {
    return '';
  }
}

/** Valida que sea una URL http(s) absoluta. */
export function isHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Formatea bytes de forma legible en español. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString('es-ES', { maximumFractionDigits: value >= 100 ? 0 : 1 })} ${units[unit]}`;
}
