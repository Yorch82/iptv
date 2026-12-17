import type { ContentKind } from './models';
import { cleanSpaces, normalizeKey, normalizeText } from './text';

export interface SeriesMatch {
  seriesTitle: string;
  season: number;
  episode: number;
  episodeTitle: string;
}

export interface ClassificationInput {
  name: string;
  groupTitle: string;
  streamUrl: string;
}

export interface ClassificationResult {
  kind: ContentKind;
  forced: boolean;
  series: SeriesMatch | null;
  scores: Record<ContentKind, number>;
}

const SERIES_PATTERNS: RegExp[] = [
  // S01E02, S1 E2, S01.E02, S01-E02, S01_E02
  /\b[sS](\d{1,2})\s*[.\-_ ]?\s*[eE](\d{1,3})\b/,
  // T01E02 (común en listas en español)
  /\b[tT](\d{1,2})\s*[.\-_ ]?\s*[eE](\d{1,3})\b/,
  // 1x02
  /\b(\d{1,2})\s*[xX]\s*(\d{1,3})\b/,
  // Temporada 1 ... Episodio 2 / Capítulo 2
  /\btemporada\s*(\d{1,2})\b[^]*?\b(?:episodio|cap[ií]tulo|cap\.?)\s*(\d{1,3})\b/i,
  // Temp 1 Ep 2 / T1 Cap 2
  /\b(?:temp|t)\s*(\d{1,2})\s*[.\-_]?\s*(?:ep|cap)\s*(\d{1,3})\b/i,
];

const QUALITY_RE =
  /\b(?:4k|uhd|full\s?hd|1080[pi]|720p|576p|480p|hdrip|blu-?ray|web-?dl|webrip|dvdrip|hdtv|x264|x265|h\.?264|h\.?265|hevc|remux|hdr10?|microhd)\b/i;

const BRACKETED_YEAR_RE = /[([][^)\]]*\b(19\d{2}|20\d{2})\b[^)\]]*[)\]]/;
const STANDALONE_YEAR_RE = /\b(19[2-9]\d|20[0-3]\d)\b/;

const GROUP_HINTS: Record<ContentKind, RegExp> = {
  series:
    /\b(?:series?|tv\s*shows?|shows?|temporadas?|doramas?|anime|novelas?|telenovelas?)\b/,
  movie: /\b(?:peliculas?|movies?|cine|cinema|films?|vod|estrenos?)\b/,
  live:
    /\b(?:live|en\s+directo|directo|tv|television|canales?|channels?|deportes?|sports?|noticias?|news)\b/,
};

const GROUP_SCORES: Record<ContentKind, number> = {
  series: 65,
  movie: 60,
  live: 50,
};

const URL_HINTS: Array<{ kind: ContentKind; score: number; re: RegExp }> = [
  { kind: 'movie', score: 85, re: /\/(?:movie|movies|vod|peliculas?|films?)(?:\/|$)/ },
  { kind: 'series', score: 85, re: /\/(?:series|serie|tv-?shows?)(?:\/|$)/ },
  { kind: 'live', score: 50, re: /\/(?:live|en-directo|directo)(?:\/|$)/ },
];

const TRAILING_SEPARATORS = /[\s\-–—_:·|]+$/;
const LEADING_SEPARATORS = /^[\s\-–—_:·|.]+/;
const TRAILING_QUALITY =
  /\s+(?:[([][^)\]]*(?:4k|uhd|1080[pi]|720p|576p|480p|hdrip|blu-?ray|web-?dl|webrip|dvdrip|hdtv|x264|x265|h\.?264|h\.?265|hevc|remux|hdr10?)[^)\]]*[)\]]|\b(?:4k|uhd|1080[pi]|720p|576p|480p|hdrip|blu-?ray|web-?dl|webrip|dvdrip|hdtv|x264|x265|h\.?264|h\.?265|hevc|remux|hdr10?|microhd)\b).*$/i;
const TRAILING_YEAR_BRACKETS = /\s*[([][^)\]]*\b(?:19\d{2}|20\d{2})\b[^)\]]*[)\]]\s*$/;

function cleanSeriesTitle(prefix: string): string {
  let title = cleanSpaces(prefix);
  title = title.replace(TRAILING_SEPARATORS, '');
  title = title.replace(TRAILING_YEAR_BRACKETS, '');
  title = title.replace(TRAILING_SEPARATORS, '');
  title = title.replace(TRAILING_QUALITY, '');
  title = title.replace(TRAILING_SEPARATORS, '');
  title = title.replace(TRAILING_YEAR_BRACKETS, '');
  title = title.replace(TRAILING_SEPARATORS, '');
  return title.trim();
}

function cleanEpisodeTitle(remainder: string): string {
  let title = remainder.replace(LEADING_SEPARATORS, '');
  title = cleanSpaces(title);
  title = title.replace(/\s*[([][^)\]]*(?:19\d{2}|20\d{2})[^)\]]*[)\]]\s*$/, '');
  title = title.replace(TRAILING_QUALITY, '');
  title = title.replace(TRAILING_SEPARATORS, '');
  return title.trim();
}

/** Extrae serie, temporada, episodio y título del episodio a partir del nombre. */
export function extractSeriesMatch(name: string): SeriesMatch | null {
  for (const pattern of SERIES_PATTERNS) {
    const match = pattern.exec(name);
    if (!match || match.index === undefined) continue;
    const season = Number.parseInt(match[1] ?? '', 10);
    const episode = Number.parseInt(match[2] ?? '', 10);
    if (!Number.isFinite(season) || !Number.isFinite(episode)) continue;

    const prefix = name.slice(0, match.index);
    const remainder = name.slice(match.index + match[0].length);
    const seriesTitle = cleanSeriesTitle(prefix) || 'Serie sin título';
    const episodeTitle = cleanEpisodeTitle(remainder);
    return { seriesTitle, season, episode, episodeTitle };
  }
  return null;
}

/** Título limpio para agrupar episodios cuando no hay patrón SxxEyy. */
export function cleanFallbackSeriesTitle(name: string): string {
  const title = cleanSeriesTitle(name);
  return title || cleanSpaces(name) || 'Serie sin título';
}

function extractUrlPath(streamUrl: string): string {
  const raw = streamUrl.trim();
  try {
    return new URL(raw).pathname.toLowerCase();
  } catch {
    const withoutQuery = raw.split(/[?#]/, 1)[0] ?? raw;
    return withoutQuery.toLowerCase();
  }
}

function groupHints(groupTitle: string): Record<ContentKind, boolean> {
  const normalized = normalizeText(groupTitle);
  return {
    series: GROUP_HINTS.series.test(normalized),
    movie: GROUP_HINTS.movie.test(normalized),
    live: GROUP_HINTS.live.test(normalized),
  };
}

export interface ClassifyOptions {
  /** Clasificación manual de un grupo; si existe, prevalece sobre la detección automática. */
  overrideKind?: ContentKind | null;
}

/**
 * Clasifica una entrada M3U en directo / película / serie combinando:
 * 1) override manual del grupo, 2) patrón de episodio en el nombre, 3) pistas de URL,
 * 4) palabras clave del group-title y 5) pistas de película en el nombre (año + calidad).
 * Sin señales, el valor por defecto es "live".
 */
export function classifyEntry(input: ClassificationInput, options: ClassifyOptions = {}): ClassificationResult {
  const scores: Record<ContentKind, number> = { live: 0, movie: 0, series: 0 };
  const seriesMatch = extractSeriesMatch(input.name);

  if (seriesMatch) scores.series += 120;

  const hints = groupHints(input.groupTitle);
  (Object.keys(hints) as ContentKind[]).forEach((kind) => {
    if (hints[kind]) scores[kind] += GROUP_SCORES[kind];
  });

  const path = extractUrlPath(input.streamUrl);
  for (const hint of URL_HINTS) {
    if (hint.re.test(path)) scores[hint.kind] += hint.score;
  }

  const hasBracketedYear = BRACKETED_YEAR_RE.test(input.name);
  const hasStandaloneYear = STANDALONE_YEAR_RE.test(input.name);
  const hasQuality = QUALITY_RE.test(input.name);
  if (hasBracketedYear) scores.movie += 40;
  else if (hasStandaloneYear && hasQuality) scores.movie += 25;
  if (hasQuality && (hasBracketedYear || hasStandaloneYear)) scores.movie += 15;

  if (options.overrideKind) {
    return { kind: options.overrideKind, forced: true, series: seriesMatch, scores };
  }

  let kind: ContentKind = 'live';
  if (scores.series > 0 && scores.series > scores.movie && scores.series >= scores.live) {
    kind = 'series';
  } else if (scores.movie > 0 && scores.movie >= scores.series && scores.movie >= scores.live) {
    kind = 'movie';
  } else if (scores.live > 0) {
    kind = 'live';
  }

  return {
    kind,
    forced: false,
    series: kind === 'series' ? seriesMatch : null,
    scores,
  };
}

export function groupKeyFor(groupTitle: string): string {
  return normalizeKey(groupTitle || 'Sin grupo');
}
