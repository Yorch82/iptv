import { normalizeText } from '../../domain/text';
import type {
  SearchCounts,
  SearchFilter,
  SearchResultItem,
  SearchResultType,
} from './searchTypes';

export interface SearchEntry {
  id: string;
  type: SearchResultType;
  countKey: 'live' | 'movie' | 'series';
  name: string;
  nameNorm: string;
  words: string[];
  logo: string;
  groupName: string;
  meta: string;
}

export interface SearchOutcome {
  items: SearchResultItem[];
  counts: SearchCounts;
  total: number;
}

/** Crea una entrada de índice normalizada (sin diacríticos, minúsculas y palabras separadas). */
export function makeSearchEntry(input: {
  id: string;
  type: SearchResultType;
  name: string;
  logo: string;
  groupName: string;
  meta: string;
}): SearchEntry {
  const nameNorm = normalizeText(input.name);
  return {
    id: input.id,
    type: input.type,
    countKey: input.type === 'channel' ? 'live' : input.type === 'movie' ? 'movie' : 'series',
    name: input.name,
    nameNorm,
    words: nameNorm.split(' ').filter(Boolean),
    logo: input.logo,
    groupName: input.groupName,
    meta: input.meta,
  };
}

/** Puntuación de relevancia: coincidencia exacta > prefijo > inicio de palabras > subcadena. */
export function scoreSearchEntry(
  entry: SearchEntry,
  normalizedQuery: string,
  tokens: string[],
): number {
  if (entry.nameNorm === normalizedQuery) return 100;
  if (entry.nameNorm.startsWith(normalizedQuery)) return 85;
  if (tokens.every((token) => entry.words.some((word) => word.startsWith(token)))) return 70;
  if (entry.nameNorm.includes(normalizedQuery)) return 55;
  return 40;
}

/**
 * Filtra y ordena el índice en memoria. Los contadores (`counts`) siempre reflejan todas las
 * coincidencias por tipo, aunque el filtro activo sea otro.
 */
export function searchEntries(
  entries: SearchEntry[],
  query: string,
  filter: SearchFilter,
  limit: number,
): SearchOutcome {
  const counts: SearchCounts = { all: 0, live: 0, movie: 0, series: 0 };
  const normalizedQuery = normalizeText(query);
  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return { items: [], counts, total: 0 };

  const matches: Array<{ entry: SearchEntry; score: number }> = [];
  for (const entry of entries) {
    let matchesAll = true;
    for (const token of tokens) {
      if (!entry.nameNorm.includes(token)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;
    counts.all += 1;
    counts[entry.countKey] += 1;
    if (filter === 'all' || filter === entry.countKey) {
      matches.push({ entry, score: scoreSearchEntry(entry, normalizedQuery, tokens) });
    }
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.entry.nameNorm < b.entry.nameNorm) return -1;
    if (a.entry.nameNorm > b.entry.nameNorm) return 1;
    return 0;
  });

  const safeLimit = Math.max(0, Math.floor(limit));
  const items: SearchResultItem[] = matches.slice(0, safeLimit).map(({ entry }) => ({
    id: entry.id,
    type: entry.type,
    name: entry.name,
    logo: entry.logo,
    groupName: entry.groupName,
    meta: entry.meta,
  }));

  return { items, counts, total: matches.length };
}
