/**
 * Parser M3U/EXTM3U tolerante y orientado a streaming.
 *
 * - No carga todo el texto en memoria de golpe: M3uStreamParser procesa líneas conforme
 *   llegan los chunks (fetch incremental o lectura de archivo).
 * - Tolera BOM, CRLF, líneas en blanco, atributos ausentes, comillas simples/dobles,
 *   valores sin comillas, comas dentro de comillas y comas en el título.
 * - Prioriza el título tras la coma; si falta, usa tvg-name; si tampoco existe, "Sin título".
 */

export interface M3uEntry {
  /** Título visible: texto tras la coma de #EXTINF (o tvg-name si falta). */
  name: string;
  /** URL del stream, sin opciones de pipe de Kodi. */
  streamUrl: string;
  tvgId: string;
  tvgName: string;
  tvgLogo: string;
  groupTitle: string;
  duration: string;
  /** Cabeceras opcionales declaradas con #EXTVLCOPT o sintaxis Kodi "|User-Agent=...". */
  httpUserAgent: string;
  httpReferrer: string;
}

export interface M3uHeader {
  present: boolean;
  attrs: Record<string, string>;
}

export interface M3uStats {
  totalLines: number;
  entryCount: number;
  ignoredLines: number;
  hasHeader: boolean;
}

export interface M3uParseResult {
  entries: M3uEntry[];
  header: M3uHeader;
  stats: M3uStats;
}

interface PendingEntry {
  duration: string;
  title: string;
  attrs: Record<string, string>;
  extGroup: string;
  httpUserAgent: string;
  httpReferrer: string;
}

interface ParsedExtinf {
  duration: string;
  attrs: Record<string, string>;
  title: string;
}

const DEFAULT_GROUP = 'Sin grupo';
const DEFAULT_TITLE = 'Sin título';
const NUMERIC_DURATION = /^-?\d+(?:\.\d+)?(?=\s|,|$)/;
const KEY_CHAR = /[A-Za-z0-9_-]/;

/** Separa la URL de las opciones tipo Kodi: http://host/x.m3u8|User-Agent=...&Referer=... */
export function splitPipeOptions(rawUrl: string): {
  url: string;
  httpUserAgent: string;
  httpReferrer: string;
} {
  const pipeIdx = rawUrl.indexOf('|');
  if (pipeIdx <= 0) return { url: rawUrl, httpUserAgent: '', httpReferrer: '' };

  const base = rawUrl.slice(0, pipeIdx).trim();
  const optionString = rawUrl.slice(pipeIdx + 1);
  if (!optionString.includes('=')) return { url: rawUrl, httpUserAgent: '', httpReferrer: '' };

  let httpUserAgent = '';
  let httpReferrer = '';
  let recognized = false;

  for (const pair of optionString.split('&')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const key = pair.slice(0, eq).trim().toLowerCase();
    const value = pair.slice(eq + 1).trim();
    if (key === 'user-agent' || key === 'http-user-agent') {
      httpUserAgent = value;
      recognized = true;
    } else if (key === 'referer' || key === 'referrer' || key === 'http-referrer' || key === 'http-referer') {
      httpReferrer = value;
      recognized = true;
    }
  }

  if (!recognized) return { url: rawUrl, httpUserAgent: '', httpReferrer: '' };
  return { url: base, httpUserAgent, httpReferrer };
}

/** Parsea los atributos de la cabecera #EXTM3U (x-tvg-url, url-tvg, etc.). */
function parseHeaderAttrs(rest: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i]!)) i += 1;
    if (i >= rest.length) break;
    const keyStart = i;
    while (i < rest.length && KEY_CHAR.test(rest[i]!)) i += 1;
    if (i === keyStart) {
      i += 1;
      continue;
    }
    const key = rest.slice(keyStart, i).toLowerCase();
    if (rest[i] !== '=') continue;
    i += 1;
    const { value, next } = readAttributeValue(rest, i);
    i = next;
    attrs[key] = value;
  }
  return attrs;
}

/**
 * Lee el valor de un atributo a partir del índice posterior a "=".
 * Soporta "valor", 'valor', \" escapes y valor sin comillas.
 */
function readAttributeValue(input: string, start: number): { value: string; next: number; closed: boolean } {
  let i = start;
  // Permitir espacios alrededor de "=": key= "value"
  while (i < input.length && (input[i] === ' ' || input[i] === '\t')) i += 1;
  const first = input[i];
  if (first === '"' || first === "'") {
    const quote = first;
    i += 1;
    let value = '';
    while (i < input.length) {
      const ch = input[i]!;
      if (ch === '\\' && i + 1 < input.length && (input[i + 1] === quote || input[i + 1] === '\\')) {
        value += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        return { value, next: i + 1, closed: true };
      }
      value += ch;
      i += 1;
    }
    // Comilla sin cerrar: nos quedamos con lo leído para no perder el resto de la línea.
    return { value: value.trimEnd(), next: i, closed: false };
  }

  const valueStart = i;
  while (i < input.length && !/\s/.test(input[i]!) && input[i] !== ',') i += 1;
  return { value: input.slice(valueStart, i), next: i, closed: true };
}

/**
 * Parsea el cuerpo de una línea #EXTINF (lo que hay tras "#EXTINF:").
 * Formato: [duración] [clave="valor" | clave='valor' | clave=valor ...],[Título con, comas]
 */
export function parseExtinf(body: string): ParsedExtinf {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = body.length;

  while (i < len && (body[i] === ' ' || body[i] === '\t')) i += 1;

  let duration = '-1';
  const durationMatch = NUMERIC_DURATION.exec(body.slice(i));
  if (durationMatch) {
    duration = durationMatch[0];
    i += duration.length;
  }

  let title = '';
  let foundSeparator = false;

  while (i < len) {
    // Saltar espacios
    while (i < len && (body[i] === ' ' || body[i] === '\t')) i += 1;
    if (i >= len) break;

    const ch = body[i]!;
    if (ch === ',') {
      title = body.slice(i + 1).trim();
      foundSeparator = true;
      break;
    }

    // Leer clave
    const keyStart = i;
    while (i < len && KEY_CHAR.test(body[i]!)) i += 1;
    if (i === keyStart) {
      // Carácter inesperado: si es comilla o similar, saltar hasta el siguiente espacio/coma.
      if (body[i] === '"' || body[i] === "'") {
        const quote = body[i];
        i += 1;
        while (i < len && body[i] !== quote) i += 1;
        if (i < len) i += 1;
      } else {
        i += 1;
      }
      continue;
    }
    const key = body.slice(keyStart, i).toLowerCase();

    // Espacios opcionales antes de '='
    let j = i;
    while (j < len && (body[j] === ' ' || body[j] === '\t')) j += 1;
    if (body[j] !== '=') {
      if (body[j] === ',') {
        // Era un token sin '=' (p. ej. duración no numérica): lo que sigue es el título.
        title = body.slice(j + 1).trim();
        foundSeparator = true;
        break;
      }
      // Token suelto sin '=': se ignora y se sigue con el resto.
      i = j;
      continue;
    }

    // Hay '=': leer valor
    i = j + 1;
    const { value, next } = readAttributeValue(body, i);
    i = next;
    attrs[key] = value;
  }

  // Si no hubo coma separadora, el título queda vacío y se usará tvg-name como fallback.
  if (!foundSeparator) title = '';

  return { duration, attrs, title };
}

function lowerAttr(attrs: Record<string, string>, key: string): string {
  const value = attrs[key];
  return typeof value === 'string' ? value.trim() : '';
}

export class M3uStreamParser {
  private buffer = '';
  private pending: PendingEntry | null = null;
  private carryOptions: { httpUserAgent: string; httpReferrer: string } = {
    httpUserAgent: '',
    httpReferrer: '',
  };
  private carriedGroup = '';
  private firstNonEmptyLine = '';
  private header: M3uHeader = { present: false, attrs: {} };
  private totalLines = 0;
  private ignoredLines = 0;
  private entryCount = 0;
  private finished = false;

  push(chunk: string): M3uEntry[] {
    if (this.finished) throw new Error('M3uStreamParser ya finalizó');
    const out: M3uEntry[] = [];
    let data = chunk;
    if (this.totalLines === 0 && this.buffer.length === 0 && data.charCodeAt(0) === 0xfeff) {
      data = data.slice(1);
    }
    this.buffer += data;

    let start = 0;
    let newlineIdx = this.buffer.indexOf('\n', start);
    while (newlineIdx !== -1) {
      let line = this.buffer.slice(start, newlineIdx);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      this.processLine(line, out);
      start = newlineIdx + 1;
      newlineIdx = this.buffer.indexOf('\n', start);
    }
    this.buffer = start > 0 ? this.buffer.slice(start) : this.buffer;
    return out;
  }

  finish(): M3uEntry[] {
    if (this.finished) return [];
    const out: M3uEntry[] = [];
    if (this.buffer.length > 0) {
      let line = this.buffer;
      if (line.endsWith('\r')) line = line.slice(0, -1);
      this.processLine(line, out);
      this.buffer = '';
    }
    // Un #EXTINF sin URL se descarta (se contabiliza como línea ignorada).
    if (this.pending) {
      this.ignoredLines += 1;
      this.pending = null;
    }
    this.finished = true;
    return out;
  }

  get result(): { header: M3uHeader; stats: M3uStats; firstNonEmptyLine: string } {
    return {
      header: this.header,
      stats: {
        totalLines: this.totalLines,
        entryCount: this.entryCount,
        ignoredLines: this.ignoredLines,
        hasHeader: this.header.present,
      },
      firstNonEmptyLine: this.firstNonEmptyLine,
    };
  }

  private processLine(rawLine: string, out: M3uEntry[]): void {
    let line = rawLine;
    if (this.totalLines === 0 && line.charCodeAt(0) === 0xfeff) line = line.slice(1);
    const trimmed = line.trim();
    if (trimmed.length === 0) return;

    this.totalLines += 1;
    if (!this.firstNonEmptyLine) this.firstNonEmptyLine = trimmed.slice(0, 120);

    if (trimmed.startsWith('#')) {
      const upper = trimmed.toUpperCase();
      if (upper === '#EXTM3U' || upper.startsWith('#EXTM3U ') || upper.startsWith('#EXTM3U\t')) {
        this.header = {
          present: true,
          attrs: parseHeaderAttrs(trimmed.slice(7)),
        };
        return;
      }

      if (upper.startsWith('#EXTINF')) {
        // Descartar un EXTINF anterior que se quedó sin URL.
        if (this.pending) this.ignoredLines += 1;
        const colon = trimmed.indexOf(':');
        const body = colon >= 0 ? trimmed.slice(colon + 1) : '';
        const parsed = parseExtinf(body);
        this.pending = {
          duration: parsed.duration,
          title: parsed.title,
          attrs: parsed.attrs,
          extGroup: this.carriedGroup,
          httpUserAgent: this.carryOptions.httpUserAgent,
          httpReferrer: this.carryOptions.httpReferrer,
        };
        this.carriedGroup = '';
        this.carryOptions = { httpUserAgent: '', httpReferrer: '' };
        return;
      }

      if (upper.startsWith('#EXTGRP:')) {
        const group = trimmed.slice(trimmed.indexOf(':') + 1).trim();
        if (this.pending) {
          this.pending.extGroup = group;
        } else {
          this.carriedGroup = group;
        }
        return;
      }

      if (upper.startsWith('#EXTVLCOPT:')) {
        const optBody = trimmed.slice(trimmed.indexOf(':') + 1);
        const eq = optBody.indexOf('=');
        if (eq > 0) {
          const key = optBody.slice(0, eq).trim().toLowerCase();
          const value = optBody.slice(eq + 1).trim();
          const target = this.pending ?? this.carryOptions;
          if (key === 'http-user-agent') target.httpUserAgent = value;
          else if (key === 'http-referrer' || key === 'http-referer') target.httpReferrer = value;
        }
        return;
      }

      // Cualquier otra etiqueta (#EXTVLCOPT, #KODIPROP, #EXT-X-..., comentarios) se ignora.
      return;
    }

    // Línea de URL
    const pending = this.pending;
    if (!pending) {
      this.ignoredLines += 1;
      return;
    }
    this.pending = null;

    const pipe = splitPipeOptions(trimmed);
    const tvgId = lowerAttr(pending.attrs, 'tvg-id');
    const tvgName = lowerAttr(pending.attrs, 'tvg-name');
    const tvgLogo = lowerAttr(pending.attrs, 'tvg-logo');
    const groupAttr = lowerAttr(pending.attrs, 'group-title');
    const title = pending.title.trim();
    const name = title || tvgName || DEFAULT_TITLE;
    const groupTitle = groupAttr || pending.extGroup.trim() || DEFAULT_GROUP;

    const entry: M3uEntry = {
      name,
      streamUrl: pipe.url,
      tvgId,
      tvgName,
      tvgLogo,
      groupTitle,
      duration: pending.duration,
      httpUserAgent: pipe.httpUserAgent || pending.httpUserAgent,
      httpReferrer: pipe.httpReferrer || pending.httpReferrer,
    };
    this.entryCount += 1;
    out.push(entry);
  }
}

/** Parsea una lista M3U completa en memoria (para tests y usos síncronos pequeños). */
export function parseM3u(text: string): M3uParseResult {
  const parser = new M3uStreamParser();
  const entries = parser.push(text);
  const tail = parser.finish();
  if (tail.length > 0) entries.push(...tail);
  return {
    entries,
    header: parser.result.header,
    stats: parser.result.stats,
  };
}

/** Heurística para detectar respuestas que claramente no son M3U (HTML, JSON). */
export function looksLikeNonPlaylist(firstNonEmptyLine: string): boolean {
  const line = firstNonEmptyLine.trim().toLowerCase();
  if (!line) return false;
  return line.startsWith('<!doctype') || line.startsWith('<html') || line.startsWith('<?xml') || line.startsWith('{') || line.startsWith('[');
}
