import type { ContentKind, SourceType } from './models';
export { formatBytes } from './text';

const dateTimeFormatter = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const rtf = new Intl.RelativeTimeFormat('es-ES', { numeric: 'auto' });

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateTimeFormatter.format(date);
}

export function formatRelativeTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return 'nunca';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diffSeconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(diffSeconds);
  if (abs < 45) return 'hace un momento';
  if (abs < 3600) return rtf.format(Math.round(diffSeconds / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diffSeconds / 3600), 'hour');
  if (abs < 86_400 * 30) return rtf.format(Math.round(diffSeconds / 86_400), 'day');
  return formatDateTime(iso);
}

export function formatCount(value: number): string {
  return value.toLocaleString('es-ES');
}

export function sourceTypeLabel(type: SourceType): string {
  switch (type) {
    case 'm3u-url':
      return 'Lista M3U por URL';
    case 'm3u-file':
      return 'Archivo local';
    case 'xtream':
      return 'Xtream Codes';
  }
}

export function sourceTypeShortLabel(type: SourceType): string {
  switch (type) {
    case 'm3u-url':
      return 'URL';
    case 'm3u-file':
      return 'Archivo';
    case 'xtream':
      return 'Xtream';
  }
}

export function kindLabel(kind: ContentKind): string {
  switch (kind) {
    case 'live':
      return 'Directo';
    case 'movie':
      return 'Películas';
    case 'series':
      return 'Series';
  }
}

export function pluralize(count: number, singular: string, plural: string): string {
  return `${formatCount(count)} ${count === 1 ? singular : plural}`;
}

/** Año entre paréntesis/corchetes del título (p. ej. "Clásico (1984) 1080p" → "1984"). */
export function extractYearFromName(name: string): string | null {
  const bracket = /[([][^)\]]*\b(19\d{2}|20[0-3]\d)\b[^)\]]*[)\]]/.exec(name);
  return bracket?.[1] ?? null;
}

/** Año corto (4 dígitos) a partir de fechas tipo "2022-03-01" o "2022". */
export function shortYear(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /\b(19\d{2}|20[0-3]\d)\b/.exec(value);
  return match?.[1] ?? null;
}

export function formatEpisodeCode(season: number, episode: number): string {
  return `T${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

export function seasonLabel(season: number): string {
  return season === 0 ? 'Especiales' : `Temporada ${season}`;
}

export function errorCodeHint(code: string): string {
  switch (code) {
    case 'INVALID_FORMAT':
      return 'Comprueba que la URL o el archivo apunten a una lista M3U/EXTM3U válida.';
    case 'HTTP':
      return 'El servidor de la lista respondió con un error. Verifica la URL o inténtalo más tarde.';
    case 'TIMEOUT':
      return 'El servidor tardó demasiado. Puede ser un problema temporal de la fuente.';
    case 'NETWORK':
      return 'No se pudo conectar. Revisa tu conexión y que el proxy local siga arrancado.';
    case 'AUTH':
      return 'Revisa el servidor, el usuario y la contraseña en Xtream Codes.';
    case 'EMPTY_LIST':
      return 'La fuente no devolvió canales, películas ni series.';
    default:
      return 'La copia anterior del catálogo se conserva intacta.';
  }
}
