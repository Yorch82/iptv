import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/data/db/database';
import { EMPTY_COUNTS, type ListRecord, type ProgressRecord } from '../src/domain/models';
import {
  hash64,
  legacyEpisodeStableKey,
  legacyItemStableKey,
  legacySeriesStableKey,
  m3uEpisodeStableKey,
  m3uItemStableKey,
  m3uSeriesStableKey,
  xtreamItemStableKey,
  xtreamSeriesStableKey,
} from '../src/domain/stableKeys';
import {
  clearHistory,
  deleteHistory,
  deleteProgress,
  getFavoriteKeys,
  getProgress,
  isFavorite,
  libraryRecordId,
  recordHistory,
  removeFavorite,
  saveProgress,
  toggleFavorite,
  type HistoryInput,
} from '../src/services/library/libraryService';
import { reclassifyGroup } from '../src/services/reclassify/groupReclassifier';
import {
  makeSearchEntry,
  scoreSearchEntry,
  searchEntries,
  type SearchEntry,
} from '../src/services/search/searchIndex';
import { runSyncJob } from '../src/services/sync/syncEngine';
import type { SyncJob, SyncSource } from '../src/services/sync/types';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixtureText = readFileSync(path.join(fixturesDir, 'realista.m3u'), 'utf8');

async function resetDb(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
}

async function seedList(id: string): Promise<void> {
  const now = '2026-01-01T00:00:00.000Z';
  const record: ListRecord = {
    id,
    name: `Lista ${id}`,
    sourceType: 'm3u-url',
    sourceMeta: {},
    secretRef: null,
    activeGeneration: null,
    counts: { ...EMPTY_COUNTS },
    createdAt: now,
    updatedAt: now,
    lastUpdated: null,
    lastError: null,
  };
  await db.lists.put(record);
}

function makeJob(source: SyncSource, listId: string, generation: string): SyncJob {
  return { jobId: `job-${generation}`, listId, generation, source };
}

function streamText(body: string): Response {
  const bytes = new TextEncoder().encode(body);
  return new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'audio/x-mpegurl; charset=utf-8', 'content-length': String(bytes.length) },
  });
}

async function syncFixture(listId: string, generation: string): Promise<void> {
  await runSyncJob(
    makeJob({ type: 'm3u-url', url: 'http://lista.example/lista.m3u' }, listId, generation),
    () => undefined,
    { fetchImpl: async () => streamText(fixtureText) },
  );
}

function makeProgress(overrides: Partial<ProgressRecord> = {}): ProgressRecord {
  const listId = overrides.listId ?? 'list-1';
  const kind = overrides.kind ?? 'movie';
  const stableKey = overrides.stableKey ?? (kind === 'movie' ? 'movie-key-1' : 'episode-key-1');
  return {
    id: libraryRecordId(listId, stableKey),
    listId,
    listName: `Lista ${listId}`,
    kind,
    stableKey,
    seriesStableKey: kind === 'episode' ? 'series-key-1' : null,
    title: kind === 'movie' ? 'Película de prueba' : 'Serie de prueba',
    subtitle: kind === 'movie' ? 'Película · Cine' : 'T01E01 · Piloto',
    poster: '',
    groupName: 'Cine',
    season: kind === 'episode' ? 1 : null,
    episode: kind === 'episode' ? 1 : null,
    episodeTitle: kind === 'episode' ? 'Piloto' : null,
    positionSec: 120,
    durationSec: 600,
    updatedAt: '2026-01-02T10:00:00.000Z',
    ...overrides,
  };
}

function makeHistoryInput(overrides: Partial<HistoryInput> = {}): HistoryInput {
  const listId = overrides.listId ?? 'list-1';
  const stableKey = overrides.stableKey ?? 'stable-1';
  return {
    listId,
    listName: `Lista ${listId}`,
    stableKey,
    entityType: 'movie',
    seriesStableKey: null,
    title: 'Título',
    subtitle: 'Película · Cine',
    poster: '',
    groupName: 'Cine',
    season: null,
    episode: null,
    episodeTitle: null,
    ...overrides,
  };
}

// -----------------------------------------------------------------------------
// Claves estables
// -----------------------------------------------------------------------------

describe('claves estables de contenido', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('es determinista, normaliza texto y distingue mayúsculas/acentos y URLs', () => {
    expect(hash64('butaca')).toMatch(/^[0-9a-f]{16}$/);
    expect(hash64('butaca')).toBe(hash64('butaca'));
    expect(hash64('butaca')).not.toBe(hash64('butacb'));

    expect(m3uItemStableKey('Canal Uno HD', 'http://x/1.ts')).toBe(
      m3uItemStableKey('  canal uno hd ', ' http://x/1.ts '),
    );
    expect(m3uItemStableKey('Canal Uno HD', 'http://x/1.ts')).not.toBe(
      m3uItemStableKey('Canal Uno HD', 'http://x/2.ts'),
    );
    expect(m3uItemStableKey('Canal Uno HD', 'http://x/1.ts')).toMatch(/^m:[0-9a-f]{16}$/);

    expect(xtreamItemStableKey('live', '1001')).toBe('x:live:1001');
    expect(xtreamItemStableKey('movie', '1001')).not.toBe(xtreamItemStableKey('live', '1001'));
    expect(xtreamSeriesStableKey('3001')).toBe('x:series:3001');

    const seriesKey = m3uSeriesStableKey('series-hd', 'mi-serie');
    expect(seriesKey).toMatch(/^m:series:[0-9a-f]{16}$/);
    expect(m3uEpisodeStableKey(seriesKey, 1, 2, 'El regreso', 'http://x/e.mkv')).toBe(
      m3uEpisodeStableKey(seriesKey, 1, 2, 'el regreso', 'http://x/e.mkv'),
    );
    expect(m3uEpisodeStableKey(seriesKey, 1, 2, 'El regreso', 'http://x/e.mkv')).not.toBe(
      m3uEpisodeStableKey(seriesKey, 1, 3, 'El regreso', 'http://x/e.mkv'),
    );
  });

  it('se mantiene entre generaciones y coincide con el cálculo legacy de migración', async () => {
    await seedList('list-1');
    await syncFixture('list-1', 'gen-1');

    const items1 = await db.items.where('[listId+generation]').equals(['list-1', 'gen-1']).toArray();
    expect(items1.length).toBeGreaterThan(0);
    const itemKeys = new Map(items1.map((item) => [item.name, item.stableKey]));
    for (const item of items1) {
      expect(legacyItemStableKey(item)).toBe(item.stableKey);
    }

    const series1 = await db.series.where('[listId+generation]').equals(['list-1', 'gen-1']).toArray();
    expect(series1.length).toBeGreaterThan(0);
    const seriesKeys = new Map(series1.map((series) => [series.name, series.stableKey]));
    const episodeKeys = new Map<string, string>();
    for (const series of series1) {
      expect(legacySeriesStableKey(series)).toBe(series.stableKey);
      const episodes = await db.episodes.where('seriesId').equals(series.id).toArray();
      expect(episodes.length).toBeGreaterThan(0);
      for (const episode of episodes) {
        episodeKeys.set(`${series.name}|${episode.season}x${episode.episode}`, episode.stableKey);
        expect(legacyEpisodeStableKey(episode, series.stableKey)).toBe(episode.stableKey);
      }
    }

    // Un refresco completo crea una generación nueva y elimina la anterior del catálogo,
    // pero las claves estables de la biblioteca personal deben seguir siendo las mismas.
    await syncFixture('list-1', 'gen-2');
    expect(await db.items.where('[listId+generation]').equals(['list-1', 'gen-1']).count()).toBe(0);

    const items2 = await db.items.where('[listId+generation]').equals(['list-1', 'gen-2']).toArray();
    expect(items2).toHaveLength(items1.length);
    for (const item of items2) {
      expect(itemKeys.get(item.name), `clave de ${item.name}`).toBe(item.stableKey);
      expect(legacyItemStableKey(item)).toBe(item.stableKey);
    }

    const series2 = await db.series.where('[listId+generation]').equals(['list-1', 'gen-2']).toArray();
    expect(series2).toHaveLength(series1.length);
    for (const series of series2) {
      expect(seriesKeys.get(series.name), `clave de serie ${series.name}`).toBe(series.stableKey);
      expect(legacySeriesStableKey(series)).toBe(series.stableKey);
      const episodes = await db.episodes.where('seriesId').equals(series.id).toArray();
      expect(episodes.length).toBeGreaterThan(0);
      for (const episode of episodes) {
        expect(episodeKeys.get(`${series.name}|${episode.season}x${episode.episode}`)).toBe(
          episode.stableKey,
        );
        expect(legacyEpisodeStableKey(episode, series.stableKey)).toBe(episode.stableKey);
      }
    }
  });

  it('se conserva al reclasificar grupos (ida, vuelta y cambio de tipo)', async () => {
    await seedList('list-1');
    await syncFixture('list-1', 'gen-1');

    const seriesBefore = await db.series.where('[listId+generation]').equals(['list-1', 'gen-1']).toArray();
    const seriesKeysBefore = seriesBefore.map((row) => row.stableKey).sort();
    const miSerieBefore = seriesBefore.find((row) => row.name === 'Mi Serie')!;
    const miSerieEpisodesBefore = await db.episodes.where('seriesId').equals(miSerieBefore.id).toArray();
    const miSerieEpisodeKeysBefore = miSerieEpisodesBefore.map((episode) => episode.stableKey);
    expect(seriesKeysBefore).toHaveLength(2);
    expect(miSerieEpisodeKeysBefore).toHaveLength(1);

    await reclassifyGroup({ listId: 'list-1', groupKey: 'series-hd', targetKind: 'movie' });
    const asItems = (await db.items.where('listId').equals('list-1').toArray()).filter(
      (item) => item.groupKey === 'series-hd',
    );
    expect(asItems).toHaveLength(2);
    for (const item of asItems) {
      expect(item.stableKey).toMatch(/^m:[0-9a-f]{16}$/);
      expect(legacyItemStableKey(item)).toBe(item.stableKey);
    }

    await reclassifyGroup({ listId: 'list-1', groupKey: 'series-hd', targetKind: 'series' });
    const seriesAfter = await db.series.where('[listId+generation]').equals(['list-1', 'gen-1']).toArray();
    // Las claves de serie se conservan en la ida y vuelta.
    expect(seriesAfter.map((row) => row.stableKey).sort()).toEqual(seriesKeysBefore);
    // Los episodios con código SxxEyy conservan también su clave; los episodios únicos sin código
    // adoptan el nombre de la película al convertir (comportamiento previo de la reclasificación).
    const miSerieAfter = seriesAfter.find((row) => row.name === 'Mi Serie')!;
    const miSerieEpisodesAfter = await db.episodes.where('seriesId').equals(miSerieAfter.id).toArray();
    expect(miSerieEpisodesAfter.map((episode) => episode.stableKey)).toEqual(miSerieEpisodeKeysBefore);

    // Mover un grupo de Directo a Películas mantiene la clave del elemento.
    const eventoBefore = (await db.items.where('listId').equals('list-1').toArray()).find(
      (item) => item.name === 'Evento especial',
    )!;
    await reclassifyGroup({ listId: 'list-1', groupKey: 'deportes', targetKind: 'movie' });
    const eventoAfter = (await db.items.where('listId').equals('list-1').toArray()).find(
      (item) => item.name === 'Evento especial',
    )!;
    expect(eventoAfter.stableKey).toBe(eventoBefore.stableKey);
    expect(eventoAfter.kind).toBe('movie');
  });
});

// -----------------------------------------------------------------------------
// Favoritos
// -----------------------------------------------------------------------------

describe('favoritos', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('añade, consulta y quita favoritos con id de lista + clave estable', async () => {
    const list = { id: 'list-1', name: 'Lista 1' };
    const input = {
      stableKey: 'm:abc123',
      entityType: 'movie' as const,
      name: 'Película de prueba',
      poster: 'http://img/poster.jpg',
      groupName: 'Cine',
    };

    expect(await isFavorite(list.id, input.stableKey)).toBe(false);
    expect(await toggleFavorite(list, input)).toBe(true);
    expect(await isFavorite(list.id, input.stableKey)).toBe(true);

    const stored = await db.favorites.get(libraryRecordId(list.id, input.stableKey));
    expect(stored).toMatchObject({
      id: `${list.id}|${input.stableKey}`,
      listId: list.id,
      listName: 'Lista 1',
      stableKey: input.stableKey,
      entityType: 'movie',
      name: 'Película de prueba',
      poster: 'http://img/poster.jpg',
      groupName: 'Cine',
    });
    expect(typeof stored?.createdAt).toBe('string');

    await toggleFavorite(list, {
      stableKey: 'ch:def456',
      entityType: 'channel',
      name: 'Canal',
      poster: '',
      groupName: 'General',
    });
    const keys = await getFavoriteKeys(list.id);
    expect(keys).toEqual(new Set([input.stableKey, 'ch:def456']));

    // Segundo toggle: lo quita.
    expect(await toggleFavorite(list, input)).toBe(false);
    expect(await isFavorite(list.id, input.stableKey)).toBe(false);
    expect(await getFavoriteKeys(list.id)).toEqual(new Set(['ch:def456']));

    await removeFavorite(list.id, 'ch:def456');
    expect(await getFavoriteKeys(list.id)).toEqual(new Set());
  });

  it('aísla los favoritos por lista aunque coincida la clave estable', async () => {
    const list1 = { id: 'list-1', name: 'Lista 1' };
    const list2 = { id: 'list-2', name: 'Lista 2' };
    const input = {
      stableKey: 'x:movie:2001',
      entityType: 'movie' as const,
      name: 'Matrix',
      poster: '',
      groupName: 'Películas',
    };

    await toggleFavorite(list1, input);
    await toggleFavorite(list2, { ...input, name: 'Matrix (lista 2)' });

    expect(await getFavoriteKeys('list-1')).toEqual(new Set(['x:movie:2001']));
    expect(await getFavoriteKeys('list-2')).toEqual(new Set(['x:movie:2001']));
    expect((await db.favorites.get('list-2|x:movie:2001'))?.name).toBe('Matrix (lista 2)');

    await removeFavorite('list-1', 'x:movie:2001');
    expect(await isFavorite('list-1', 'x:movie:2001')).toBe(false);
    expect(await isFavorite('list-2', 'x:movie:2001')).toBe(true);
  });
});

// -----------------------------------------------------------------------------
// Continuar viendo
// -----------------------------------------------------------------------------

describe('progreso de reproducción (continuar viendo)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('guarda, actualiza, consulta y borra la posición de películas y episodios', async () => {
    const movie = makeProgress();
    await saveProgress(movie);
    expect(await getProgress('list-1', 'movie-key-1')).toEqual(movie);

    const updated = makeProgress({ positionSec: 240, durationSec: 900, updatedAt: '2026-01-02T11:00:00.000Z' });
    await saveProgress(updated);
    expect((await getProgress('list-1', 'movie-key-1'))?.positionSec).toBe(240);
    expect(await db.progress.count()).toBe(1);

    const episode = makeProgress({
      kind: 'episode',
      stableKey: 'episode-key-1',
      positionSec: 42,
      durationSec: 1800,
    });
    await saveProgress(episode);
    expect(await getProgress('list-1', 'episode-key-1')).toEqual(episode);
    expect(await getProgress('list-2', 'episode-key-1')).toBeUndefined();

    await deleteProgress('list-1', 'movie-key-1');
    expect(await getProgress('list-1', 'movie-key-1')).toBeUndefined();
    expect(await getProgress('list-1', 'episode-key-1')).toEqual(episode);
  });

  it('ignora registros inválidos (duración cero, NaN o clave vacía)', async () => {
    await saveProgress(makeProgress({ durationSec: 0 }));
    await saveProgress(makeProgress({ durationSec: -10 }));
    await saveProgress(makeProgress({ positionSec: Number.NaN }));
    await saveProgress(makeProgress({ durationSec: Number.POSITIVE_INFINITY }));
    await saveProgress(makeProgress({ stableKey: '' }));
    expect(await db.progress.count()).toBe(0);

    await saveProgress(makeProgress({ positionSec: 0 }));
    expect(await db.progress.count()).toBe(1);
  });
});

// -----------------------------------------------------------------------------
// Historial reciente
// -----------------------------------------------------------------------------

describe('historial reciente', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('registra reproducciones, incrementa playCount y actualiza la entrada existente', async () => {
    await recordHistory(
      makeHistoryInput({
        stableKey: 'movie-1',
        title: 'Matrix',
        lastWatchedAt: '2026-01-01T10:00:00.000Z',
      }),
    );
    let row = await db.history.get('list-1|movie-1');
    expect(row).toMatchObject({
      id: 'list-1|movie-1',
      listId: 'list-1',
      listName: 'Lista list-1',
      stableKey: 'movie-1',
      entityType: 'movie',
      title: 'Matrix',
      playCount: 1,
      lastWatchedAt: '2026-01-01T10:00:00.000Z',
    });

    await recordHistory(
      makeHistoryInput({
        stableKey: 'movie-1',
        title: 'Matrix',
        lastWatchedAt: '2026-01-01T12:30:00.000Z',
      }),
    );
    row = await db.history.get('list-1|movie-1');
    expect(row).toMatchObject({ playCount: 2, lastWatchedAt: '2026-01-01T12:30:00.000Z' });
    expect(await db.history.count()).toBe(1);

    await recordHistory(
      makeHistoryInput({
        stableKey: 'episode-1',
        entityType: 'episode',
        seriesStableKey: 'series-1',
        title: 'Serie de prueba',
        subtitle: 'T01E01 · Piloto',
        season: 1,
        episode: 1,
        episodeTitle: 'Piloto',
        lastWatchedAt: '2026-01-01T13:00:00.000Z',
      }),
    );
    const episode = await db.history.get('list-1|episode-1');
    expect(episode).toMatchObject({
      entityType: 'episode',
      seriesStableKey: 'series-1',
      season: 1,
      episode: 1,
      episodeTitle: 'Piloto',
      playCount: 1,
    });
    expect(await db.history.count()).toBe(2);
  });

  it('limita el historial a 100 entradas por lista conservando las más recientes', async () => {
    await recordHistory(
      makeHistoryInput({ listId: 'list-2', stableKey: 'otra-lista', lastWatchedAt: '2020-01-01T00:00:00.000Z' }),
    );
    const base = Date.parse('2026-01-01T00:00:00.000Z');
    for (let index = 0; index < 105; index += 1) {
      await recordHistory(
        makeHistoryInput({
          stableKey: `k-${index}`,
          title: `Entrada ${index}`,
          lastWatchedAt: new Date(base + index * 1000).toISOString(),
        }),
      );
    }

    expect(await db.history.where('listId').equals('list-1').count()).toBe(100);
    expect(await db.history.get('list-1|k-0')).toBeUndefined();
    expect(await db.history.get('list-1|k-4')).toBeUndefined();
    expect(await db.history.get('list-1|k-5')).toBeDefined();
    expect(await db.history.get('list-1|k-104')).toBeDefined();
    // El historial de otra lista no se ve afectado.
    expect(await db.history.get('list-2|otra-lista')).toBeDefined();
  });

  it('elimina una entrada concreta y vacía el historial solo de la lista indicada', async () => {
    await recordHistory(makeHistoryInput({ stableKey: 'a' }));
    await recordHistory(makeHistoryInput({ stableKey: 'b' }));
    await recordHistory(makeHistoryInput({ listId: 'list-2', stableKey: 'a' }));

    await deleteHistory('list-1', 'a');
    expect(await db.history.get('list-1|a')).toBeUndefined();
    expect(await db.history.get('list-1|b')).toBeDefined();
    expect(await db.history.get('list-2|a')).toBeDefined();

    await clearHistory('list-1');
    expect(await db.history.where('listId').equals('list-1').count()).toBe(0);
    expect(await db.history.where('listId').equals('list-2').count()).toBe(1);
  });
});

// -----------------------------------------------------------------------------
// Índice de búsqueda (lógica pura compartida con el Web Worker)
// -----------------------------------------------------------------------------

function buildEntries(): SearchEntry[] {
  return [
    makeSearchEntry({
      id: 'c1',
      type: 'channel',
      name: 'Canal Uno HD',
      logo: '',
      groupName: 'General',
      meta: 'Directo · General',
    }),
    makeSearchEntry({
      id: 'c2',
      type: 'channel',
      name: 'Canal Dos',
      logo: '',
      groupName: 'General',
      meta: 'Directo · General',
    }),
    makeSearchEntry({
      id: 'c3',
      type: 'channel',
      name: 'Señal con ñandú',
      logo: '',
      groupName: 'Varios',
      meta: 'Directo · Varios',
    }),
    makeSearchEntry({
      id: 'm1',
      type: 'movie',
      name: 'Matrix',
      logo: '',
      groupName: 'Cine',
      meta: 'Película · 1999',
    }),
    makeSearchEntry({
      id: 'm2',
      type: 'movie',
      name: 'Matrix Recargado',
      logo: '',
      groupName: 'Cine',
      meta: 'Película · 2003',
    }),
    makeSearchEntry({
      id: 'm3',
      type: 'movie',
      name: 'El Matrix Definitivo',
      logo: '',
      groupName: 'Cine',
      meta: 'Película · Cine',
    }),
    makeSearchEntry({
      id: 's1',
      type: 'series',
      name: 'Mi Serie',
      logo: '',
      groupName: 'Series',
      meta: 'Serie · 2 episodios',
    }),
  ];
}

describe('búsqueda global: puntuación y filtrado', () => {
  const entries = buildEntries();

  it('puntúa coincidencia exacta, prefijo, inicio de palabra, subcadena y parcial', () => {
    const matrix = entries.find((entry) => entry.id === 'm3')!;
    expect(scoreSearchEntry(matrix, 'el matrix definitivo', ['el', 'matrix', 'definitivo'])).toBe(100);
    expect(scoreSearchEntry(matrix, 'el matrix', ['el', 'matrix'])).toBe(85);
    expect(scoreSearchEntry(matrix, 'matrix', ['matrix'])).toBe(70);
    expect(scoreSearchEntry(matrix, 'atri', ['atri'])).toBe(55);
    expect(scoreSearchEntry(matrix, 'atrix atri', ['atrix', 'atri'])).toBe(40);
  });

  it('ordena por relevancia y desempata alfabéticamente', () => {
    const all = searchEntries(entries, 'canal', 'all', 60);
    expect(all.total).toBe(2);
    expect(all.counts).toEqual({ all: 2, live: 2, movie: 0, series: 0 });
    expect(all.items.map((item) => item.name)).toEqual(['Canal Dos', 'Canal Uno HD']);
    expect(all.items.map((item) => item.type)).toEqual(['channel', 'channel']);

    const matrix = searchEntries(entries, 'matrix', 'all', 60);
    expect(matrix.total).toBe(3);
    expect(matrix.items.map((item) => item.name)).toEqual([
      'Matrix',
      'Matrix Recargado',
      'El Matrix Definitivo',
    ]);
    expect(matrix.counts).toEqual({ all: 3, live: 0, movie: 3, series: 0 });
    expect(matrix.items[0]).toEqual({
      id: 'm1',
      type: 'movie',
      name: 'Matrix',
      logo: '',
      groupName: 'Cine',
      meta: 'Película · 1999',
    });
  });

  it('filtra por tipo sin alterar los contadores globales', () => {
    const live = searchEntries(entries, 'matrix', 'live', 60);
    expect(live.items).toEqual([]);
    expect(live.total).toBe(0);
    expect(live.counts).toEqual({ all: 3, live: 0, movie: 3, series: 0 });

    const movie = searchEntries(entries, 'matrix', 'movie', 60);
    expect(movie.total).toBe(3);
    expect(movie.items).toHaveLength(3);

    const series = searchEntries(entries, 'serie', 'series', 60);
    expect(series.items.map((item) => item.name)).toEqual(['Mi Serie']);
    expect(series.counts).toEqual({ all: 1, live: 0, movie: 0, series: 1 });
  });

  it('exige todos los términos, ignora acentos y mayúsculas', () => {
    const multi = searchEntries(entries, 'canal hd', 'all', 60);
    expect(multi.items.map((item) => item.name)).toEqual(['Canal Uno HD']);
    expect(multi.counts).toEqual({ all: 1, live: 1, movie: 0, series: 0 });

    expect(searchEntries(entries, 'senal', 'all', 60).items.map((item) => item.name)).toEqual([
      'Señal con ñandú',
    ]);
    expect(searchEntries(entries, 'ÑANDÚ', 'all', 60).items.map((item) => item.name)).toEqual([
      'Señal con ñandú',
    ]);
    expect(searchEntries(entries, 'MATRIX', 'all', 60).total).toBe(
      searchEntries(entries, 'matrix', 'all', 60).total,
    );
    expect(searchEntries(entries, 'canal matrix', 'all', 60).total).toBe(0);
  });

  it('aplica el límite de resultados y devuelve vacío con consultas en blanco', () => {
    const limited = searchEntries(entries, 'matrix', 'all', 2);
    expect(limited.items).toHaveLength(2);
    expect(limited.total).toBe(3);
    expect(limited.items.map((item) => item.name)).toEqual(['Matrix', 'Matrix Recargado']);

    const none = searchEntries(entries, 'matrix', 'all', 0);
    expect(none.items).toEqual([]);
    expect(none.total).toBe(3);

    const blank = searchEntries(entries, '   ', 'all', 60);
    expect(blank).toEqual({ items: [], counts: { all: 0, live: 0, movie: 0, series: 0 }, total: 0 });
  });
});
