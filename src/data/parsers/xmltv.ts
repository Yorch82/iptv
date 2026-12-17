/**
 * Parser XMLTV tolerante y orientado a streaming.
 *
 * - Procesa el documento por trozos (como llega del proxy) extrayendo solo los bloques
 *   `<programme>…</programme>`; ignora `<channel>` y cualquier otra etiqueta.
 * - Soporta comillas simples/dobles en atributos, entidades XML, CDATA, etiquetas
 *   multilingües (prefiere `es`) y fechas `YYYYMMDDhhmmss +ZZZZ` (segundos y zona opcionales).
 * - Filtra por ventana horaria para no almacenar programas pasados ni demasiado lejanos.
 */
import { normalizeEpgChannelId } from '../../domain/epg';

export interface XmltvProgramme {
  /** Identificador de canal normalizado. */
  channelId: string;
  /** Inicio y fin en milisegundos UTC. */
  start: number;
  end: number;
  title: string;
  description: string;
  category: string;
}

export interface XmltvParserOptions {
  /** Descarta programas que terminen antes de este instante (ms UTC). */
  windowStart?: number;
  /** Descarta programas que empiecen después de este instante (ms UTC). */
  windowEnd?: number;
  /** Límite de seguridad para bloques `<programme>` corruptos sin cierre. */
  maxBufferChars?: number;
}

const MAX_TITLE = 200;
const MAX_DESC = 400;
const MAX_CATEGORY = 80;

export function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        let code: number;
        if (entity[1] === 'x' || entity[1] === 'X') code = Number.parseInt(entity.slice(2), 16);
        else code = Number.parseInt(entity.slice(1), 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
    }
  });
}

/**
 * Convierte una fecha XMLTV a milisegundos UTC.
 * Formatos aceptados: `20261217200000 +0100`, `20261217200000+0100`, `202612172000 +0000`,
 * `20261217200000` (sin zona: se interpreta como UTC).
 */
export function parseXmltvDate(value: string): number | null {
  const trimmed = value.trim();
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-])(\d{2}):?(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(utc)) return null;
  // Rechaza fechas imposibles como el 31 de febrero (Date.UTC las desborda al mes siguiente).
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  if (match[7]) {
    const offsetHours = Number(match[8]);
    const offsetMinutes = Number(match[9]);
    if (offsetHours > 14 || offsetMinutes > 59) return null;
    // +0100 significa hora local = UTC + 1 h → UTC = local − offset.
    const sign = match[7] === '+' ? 1 : -1;
    utc -= sign * (offsetHours * 60 + offsetMinutes) * 60_000;
  }
  return utc;
}

function stripTags(input: string): string {
  return input.replace(/<[^>]*>/g, ' ');
}

/** Extrae texto de un fragmento XML: respeta CDATA y decodifica entidades. */
function extractText(raw: string): string {
  let out = '';
  const cdataRe = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = cdataRe.exec(raw))) {
    out += decodeXmlEntities(stripTags(raw.slice(last, match.index)));
    out += match[1] ?? '';
    last = match.index + match[0].length;
  }
  out += decodeXmlEntities(stripTags(raw.slice(last)));
  return out.replace(/\s+/g, ' ').trim();
}

/** Busca la primera etiqueta hija no vacía; si hay varias, prefiere idioma español. */
function pickTagText(block: string, tag: string): string {
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  let first = '';
  let match: RegExpExecArray | null;
  while ((match = re.exec(block))) {
    const text = extractText(match[2] ?? '');
    if (!text) continue;
    const attrs = match[1] ?? '';
    const langMatch = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const lang = (langMatch?.[1] ?? langMatch?.[2] ?? '').toLowerCase();
    if (lang === 'es' || lang.startsWith('es-')) return text;
    if (!first) first = text;
  }
  return first;
}

function parseOpenTagAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attrText))) {
    attrs[(match[1] ?? '').toLowerCase()] = decodeXmlEntities(match[2] ?? match[3] ?? '').trim();
  }
  return attrs;
}

interface OpenTag {
  index: number;
  tagEnd: number;
  attrsText: string;
  selfClosing: boolean;
}

/** Localiza la siguiente etiqueta `<programme …>` completa dentro del buffer. */
function findProgrammeOpen(input: string): OpenTag | null {
  const lower = input.toLowerCase();
  let from = 0;
  while (from < input.length) {
    const idx = lower.indexOf('<programme', from);
    if (idx === -1) return null;
    const nextChar = input[idx + '<programme'.length];
    if (nextChar !== undefined && !/[\s/>]/.test(nextChar)) {
      from = idx + 1;
      continue;
    }
    let i = idx + '<programme'.length;
    let quote: string | null = null;
    let closed = false;
    while (i < input.length) {
      const ch = input[i]!;
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        closed = true;
        break;
      }
      i += 1;
    }
    if (!closed) return null; // etiqueta de apertura incompleta: esperar más datos
    const raw = input.slice(idx, i + 1);
    const selfClosing = /\/\s*>$/.test(raw);
    const attrsText = raw.slice('<programme'.length, selfClosing ? raw.length - 2 : raw.length - 1);
    return { index: idx, tagEnd: i + 1, attrsText, selfClosing };
  }
  return null;
}

export class XmltvStreamParser {
  private buffer = '';
  private readonly windowStart?: number;
  private readonly windowEnd?: number;
  private readonly maxBufferChars: number;
  private finished = false;

  constructor(options: XmltvParserOptions = {}) {
    this.windowStart = options.windowStart;
    this.windowEnd = options.windowEnd;
    this.maxBufferChars = options.maxBufferChars ?? 4_000_000;
  }

  push(chunk: string): XmltvProgramme[] {
    if (this.finished) throw new Error('XmltvStreamParser ya finalizó');
    if (chunk) this.buffer += chunk;
    const out: XmltvProgramme[] = [];

    for (;;) {
      const open = findProgrammeOpen(this.buffer);
      if (!open) {
        // Conserva solo una cola pequeña por si el siguiente trozo parte una etiqueta.
        if (this.buffer.length > 4096) this.buffer = this.buffer.slice(-2048);
        break;
      }
      if (open.index > 0) {
        // Recorta lo anterior al programa y recalcula los índices relativos al nuevo buffer.
        this.buffer = this.buffer.slice(open.index);
        open.tagEnd -= open.index;
        open.index = 0;
      }
      if (open.selfClosing) {
        this.buffer = this.buffer.slice(open.tagEnd);
        continue;
      }
      const lowerBuffer = this.buffer.toLowerCase();
      const closeIdx = lowerBuffer.indexOf('</programme>', open.tagEnd);
      const nextOpenIdx = lowerBuffer.indexOf('<programme', open.tagEnd);
      if (nextOpenIdx !== -1 && (closeIdx === -1 || nextOpenIdx < closeIdx)) {
        // Bloque sin cierre antes de otro <programme>: descarta la apertura corrupta.
        this.buffer = this.buffer.slice(open.tagEnd);
        continue;
      }
      if (closeIdx === -1) {
        if (this.buffer.length > this.maxBufferChars) {
          // Bloque anómalo sin cierre: se descarta la apertura y se sigue buscando.
          this.buffer = this.buffer.slice(open.tagEnd);
          continue;
        }
        break; // esperar más datos
      }
      const block = this.buffer.slice(open.tagEnd, closeIdx);
      this.buffer = this.buffer.slice(closeIdx + '</programme>'.length);
      const programme = this.parseProgramme(open.attrsText, block);
      if (programme) out.push(programme);
    }

    return out;
  }

  /** Finaliza el parseo y descarta cualquier resto incompleto. */
  finish(): XmltvProgramme[] {
    if (this.finished) return [];
    this.buffer = '';
    this.finished = true;
    return [];
  }

  private parseProgramme(attrsText: string, block: string): XmltvProgramme | null {
    const attrs = parseOpenTagAttrs(attrsText);
    const channelRaw = attrs.channel ?? '';
    if (!channelRaw) return null;
    const start = attrs.start ? parseXmltvDate(attrs.start) : null;
    const stopRaw = attrs.stop ?? attrs.end ?? '';
    const end = stopRaw ? parseXmltvDate(stopRaw) : null;
    if (start === null || end === null || end <= start) return null;
    if (this.windowStart !== undefined && end <= this.windowStart) return null;
    if (this.windowEnd !== undefined && start >= this.windowEnd) return null;

    const title = (pickTagText(block, 'title') || '(Sin título)').slice(0, MAX_TITLE);
    const description = pickTagText(block, 'desc').slice(0, MAX_DESC);
    const category = pickTagText(block, 'category').slice(0, MAX_CATEGORY);

    return {
      channelId: normalizeEpgChannelId(channelRaw),
      start,
      end,
      title,
      description,
      category,
    };
  }
}
