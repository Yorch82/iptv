/** Utilidades puras de la guía XMLTV (EPG). */

/** Normaliza un identificador de canal XMLTV para emparejarlo con `tvgId`/`epg_channel_id`. */
export function normalizeEpgChannelId(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Extrae la primera URL http(s) de guía de la cabecera `#EXTM3U` (`x-tvg-url`, `url-tvg`, `x-tvg`).
 * Algunas listas separan varias URLs con comas.
 */
export function pickHeaderEpgUrl(attrs: Record<string, string>): string | null {
  for (const key of ['x-tvg-url', 'url-tvg', 'x-tvg']) {
    const value = attrs[key];
    if (!value) continue;
    for (const part of value.split(',')) {
      const candidate = part.trim();
      if (/^https?:\/\/\S+$/i.test(candidate)) return candidate;
    }
  }
  return null;
}

/** Hora local corta (HH:MM) para la interfaz. */
export function formatEpgClock(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** Rango horario «20:00–21:00». */
export function formatEpgRange(start: number, end: number): string {
  return `${formatEpgClock(start)}–${formatEpgClock(end)}`;
}

/** Porcentaje transcurrido de un programa (0–100). */
export function epgProgressPercent(start: number, end: number, nowMs: number): number {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.max(0, Math.min(100, ((nowMs - start) / (end - start)) * 100));
}
