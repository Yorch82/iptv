import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/data/db/database';
import {
  getAdjacentItem,
  getEpisodesForSeries,
  getGroupsByKind,
  getItemsPage,
  getSeriesPage,
} from '../src/data/db/catalogQueries';
import { EMPTY_COUNTS, type ListRecord } from '../src/domain/models';
import {
  canOverrideGroup,
  reclassifyGroup,
} from '../src/services/reclassify/groupReclassifier';
import { runSyncJob } from '../src/services/sync/syncEngine';
import type { SyncJob, SyncSource } from '../src/services/sync/types';
import {
  loadXtreamSeriesEpisodes,
  parseXtreamSeriesInfo,
} from '../src/services/xtreamSeriesService';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixtureText = readFileSync(path.join(fixturesDir, 'realista.m3u'), 'utf8');

async function resetDb(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
}

async function seedList(id: string, sourceType: ListRecord['sourceType']): Promise<void> {
  const now = '2026-01-01T00:00:00.000Z';
  await db.lists.put({
    id,
    name: `Lista ${id}`,
    sourceType,
    sourceMeta: {},
    secretRef: null,
    activeGeneration: null,
    counts: { ...EMPTY_COUNTS },
    createdAt: now,
    updatedAt: now,
    lastUpdated: null,
    lastError: null,
  });
}

function makeJob(
  source: SyncSource,
  options: { listId: string; generation: string; jobId?: string },
): SyncJob {
  return {
    jobId: options.jobId ?? `job-${options.generation}`,
    listId: options.listId,
    generation: options.generation,
    source,
  };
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
    makeJob({ type: 'm3u-url', url: 'http://lista.example/lista.m3u' }, { listId, generation }),
    () => undefined,
    { fetchImpl: async () => streamText(fixtureText) },
  );
}

// -----------------------------------------------------------------------------
// Mock Xtream reutilizable
// -----------------------------------------------------------------------------

const account = { user_info: { auth: 1 } };
const xtreamResponses: Record<string, unknown> = {
  '': account,
  get_live_categories: [
    { category_id: '1', category_name: 'General' },
    { category_id: '2', category_name: 'Deportes' },
  ],
  get_vod_categories: [{ category_id: '10', category_name: 'Películas' }],
  get_series_categories: [{ category_id: '20', category_name: 'Series' }],
  get_live_streams: [
    { stream_id: 1001, name: 'Canal Uno', category_id: '1' },
    { stream_id: 1002, name: 'Canal Dos', category_id: '1' },
    { stream_id: 1003, name: 'Evento', category_id: '2' },
    { stream_id: 1004, name: 'Sin categoría', category_id: '99' },
  ],
  get_vod_streams: [
    { stream_id: 2001, name: 'Matrix', category_id: '10', container_extension: 'mp4' },
    { stream_id: 2002, name: 'Clásico', category_id: '10', container_extension: 'mkv' },
  ],
  get_series: [
    { series_id: 3001, name: 'Mi Serie Xtream', category_id: '20', cover: 'http://img/serie.jpg', rating: '8.1' },
    { series_id: 3002, name: 'Otra Serie Xtream', category_id: '20' },
  ],
};

const xtreamFetch: typeof fetch = async (input) => {
  const outer = new URL(String(input), 'http://localhost');
  const inner = new URL(outer.searchParams.get('url') as string);
  const action = inner.searchParams.get('action') ?? '';
  return new Response(JSON.stringify(xtreamResponses[action] ?? []), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};

async function syncXtream(listId: string, generation: string): Promise<void> {
  const source: SyncSource = {
    type: 'xtream',
    server: 'http://xtream.example:8080',
    username: 'user123',
    password: 'secretpass',
  };
  await runSyncJob(makeJob(source, { listId, generation }), () => undefined, {
    fetchImpl: xtreamFetch,
  });
}

describe('consultas paginadas del catálogo', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('ordena grupos, canales, películas y series y pagina con los índices v2', async () => {
    await seedList('list-1', 'm3u-url');
    await syncFixture('list-1', 'gen-1');

    const liveGroups = await getGroupsByKind('list-1', 'gen-1', 'live');
    expect(liveGroups.map((group) => group.name)).toEqual(['General', 'Sin grupo', 'Deportes']);
    expect(liveGroups.map((group) => group.count)).toEqual([1, 2, 1]);

    const movieGroups = await getGroupsByKind('list-1', 'gen-1', 'movie');
    expect(movieGroups.map((group) => `${group.name}:${group.count}`)).toEqual([
      'Películas, Acción:1',
      'Cine | Clásicos:1',
    ]);

    const seriesGroups = await getGroupsByKind('list-1', 'gen-1', 'series');
    expect(seriesGroups.map((group) => group.name)).toEqual(['Series HD']);

    const firstPage = await getItemsPage({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: null,
      offset: 0,
      limit: 2,
    });
    expect(firstPage.map((item) => item.name)).toEqual(['Canal Uno HD', 'Señal con ñandú y emoji 🎬']);

    const secondPage = await getItemsPage({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: null,
      offset: 2,
      limit: 2,
    });
    expect(secondPage.map((item) => item.name)).toEqual(['Evento especial', 'Sin grupo ni logo']);

    const generalGroup = liveGroups.find((group) => group.key === 'general')!;
    const filtered = await getItemsPage({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: generalGroup.id,
      offset: 0,
      limit: 10,
    });
    expect(filtered.map((item) => item.name)).toEqual(['Canal Uno HD']);

    const allSeries = await getSeriesPage({
      listId: 'list-1',
      generation: 'gen-1',
      groupId: null,
      offset: 0,
      limit: 10,
    });
    expect(allSeries.map((row) => row.name)).toEqual(['Mi Serie', 'Serie Sola']);

    const seriesPage = await getSeriesPage({
      listId: 'list-1',
      generation: 'gen-1',
      groupId: seriesGroups[0]!.id,
      offset: 1,
      limit: 1,
    });
    expect(seriesPage.map((row) => row.name)).toEqual(['Serie Sola']);

    const episodes = await getEpisodesForSeries(allSeries[0]!.id);
    expect(episodes.map((episode) => `${episode.season}x${episode.episode}:${episode.title}`)).toEqual([
      '1x2:El regreso',
    ]);

    // Zapping: siguiente/anterior con orden numérico y vuelta circular.
    const allLive = await getItemsPage({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: null,
      offset: 0,
      limit: 10,
    });
    const liveNames = allLive.map((item) => item.name);
    expect(liveNames).toEqual(['Canal Uno HD', 'Señal con ñandú y emoji 🎬', 'Evento especial', 'Sin grupo ni logo']);
    const next1 = await getAdjacentItem({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: null,
      order: allLive[0]!.order,
      direction: 'next',
    });
    expect(next1?.name).toBe('Señal con ñandú y emoji 🎬');
    const wrapNext = await getAdjacentItem({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: null,
      order: allLive[3]!.order,
      direction: 'next',
    });
    expect(wrapNext?.name).toBe('Canal Uno HD');
    const wrapPrev = await getAdjacentItem({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: null,
      order: allLive[0]!.order,
      direction: 'prev',
    });
    expect(wrapPrev?.name).toBe('Sin grupo ni logo');
    const prevInGroup = await getAdjacentItem({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: liveGroups.find((group) => group.key === 'sin-grupo')!.id,
      order: allLive[1]!.order,
      direction: 'prev',
    });
    expect(prevInGroup?.name).toBe('Sin grupo ni logo');
    const noWrap = await getAdjacentItem({
      listId: 'list-1',
      generation: 'gen-1',
      kind: 'live',
      groupId: liveGroups.find((group) => group.key === 'general')!.id,
      order: allLive[0]!.order,
      direction: 'next',
      wrap: false,
    });
    expect(noWrap).toBeNull();
  });
});

describe('corrección manual de categoría de un grupo (M3U)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('mueve un grupo de Directo a Películas y persiste en el siguiente refresco', async () => {
    await seedList('list-1', 'm3u-url');
    await syncFixture('list-1', 'gen-1');

    const result = await reclassifyGroup({ listId: 'list-1', groupKey: 'deportes', targetKind: 'movie' });
    expect(result.moved).toBe(1);
    expect(result.counts).toEqual({
      live: 3,
      movies: 3,
      series: 2,
      episodes: 2,
      total: 8,
      groups: 6,
    });

    const groups = await db.groups.where('[listId+generation]').equals(['list-1', 'gen-1']).toArray();
    const deportes = groups.filter((group) => group.key === 'deportes');
    expect(deportes).toHaveLength(1);
    expect(deportes[0]).toMatchObject({ kind: 'movie', count: 1 });

    const eventItem = (await db.items.where('listId').equals('list-1').toArray()).find(
      (item) => item.name === 'Evento especial',
    );
    expect(eventItem).toMatchObject({ kind: 'movie', groupId: deportes[0]!.id, groupKey: 'deportes', xtreamKind: null });

    const override = await db.overrides.get('list-1|deportes');
    expect(override).toMatchObject({ kind: 'movie', groupName: 'Deportes' });
    expect((await db.lists.get('list-1'))?.counts).toEqual(result.counts);

    // Un refresco posterior vuelve a descargar la lista y aplica el override guardado.
    await syncFixture('list-1', 'gen-2');
    const refreshedGroups = await getGroupsByKind('list-1', 'gen-2', 'movie');
    expect(refreshedGroups.find((group) => group.key === 'deportes')?.count).toBe(1);
    expect((await db.lists.get('list-1'))?.counts).toEqual(result.counts);
    const refreshedLiveGroups = await getGroupsByKind('list-1', 'gen-2', 'live');
    expect(refreshedLiveGroups.some((group) => group.key === 'deportes')).toBe(false);
  });

  it('convierte una película en serie y una serie en películas conservando el contenido', async () => {
    await seedList('list-1', 'm3u-url');
    await syncFixture('list-1', 'gen-1');

    const toSeries = await reclassifyGroup({ listId: 'list-1', groupKey: 'cine-clasicos', targetKind: 'series' });
    expect(toSeries.moved).toBe(1);
    expect(toSeries.counts).toMatchObject({ live: 4, movies: 1, series: 3, episodes: 3, total: 8, groups: 6 });

    const seriesRows = await db.series.where('listId').equals('list-1').toArray();
    const clasico = seriesRows.find((row) => row.name === 'Clásico');
    expect(clasico).toMatchObject({ groupKey: 'cine-clasicos', episodeCount: 1, xtreamSeriesId: null });
    const clasicoEpisodes = await db.episodes.where('seriesId').equals(clasico!.id).toArray();
    expect(clasicoEpisodes[0]).toMatchObject({
      season: 1,
      episode: 1,
      title: 'Clásico (1984) 1080p',
      streamUrl: 'http://stream.example.invalid/movie/user/pass/2007.mkv',
    });

    const backToMovies = await reclassifyGroup({ listId: 'list-1', groupKey: 'cine-clasicos', targetKind: 'movie' });
    expect(backToMovies.counts).toMatchObject({ live: 4, movies: 2, series: 2, episodes: 2, total: 8, groups: 6 });
    const restored = (await db.items.where('listId').equals('list-1').toArray()).find((item) =>
      item.name.startsWith('Clásico'),
    );
    expect(restored).toMatchObject({ kind: 'movie', groupKey: 'cine-clasicos' });
    expect(restored?.streamUrl).toBe('http://stream.example.invalid/movie/user/pass/2007.mkv');
  });

  it('convierte un grupo de series en películas y de vuelta a series', async () => {
    await seedList('list-1', 'm3u-url');
    await syncFixture('list-1', 'gen-1');

    const toMovies = await reclassifyGroup({ listId: 'list-1', groupKey: 'series-hd', targetKind: 'movie' });
    expect(toMovies.moved).toBe(2);
    expect(toMovies.counts).toMatchObject({ live: 4, movies: 4, series: 0, episodes: 0, total: 8, groups: 6 });
    expect(await db.series.where('listId').equals('list-1').count()).toBe(0);
    expect(await db.episodes.where('listId').equals('list-1').count()).toBe(0);

    const items = await db.items.where('listId').equals('list-1').toArray();
    expect(items.filter((item) => item.groupKey === 'series-hd').map((item) => item.name).sort()).toEqual([
      'Mi Serie T01E02 - El regreso',
      'Serie Sola',
    ]);

    const backToSeries = await reclassifyGroup({ listId: 'list-1', groupKey: 'series-hd', targetKind: 'series' });
    expect(backToSeries.counts).toMatchObject({ live: 4, movies: 2, series: 2, episodes: 2, total: 8, groups: 6 });
    const restoredSeries = await db.series.where('listId').equals('list-1').toArray();
    expect(restoredSeries.some((row) => row.name === 'Mi Serie' && row.episodeCount === 1)).toBe(true);
    expect(restoredSeries.some((row) => row.name === 'Serie Sola')).toBe(true);
  });

  it('rechaza grupos inexistentes sin modificar el catálogo', async () => {
    await seedList('list-1', 'm3u-url');
    await syncFixture('list-1', 'gen-1');
    const before = (await db.lists.get('list-1'))?.counts;

    await expect(
      reclassifyGroup({ listId: 'list-1', groupKey: 'no-existe', targetKind: 'movie' }),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect((await db.lists.get('list-1'))?.counts).toEqual(before);
    expect(await db.overrides.count()).toBe(0);
  });
});

describe('corrección manual de categoría de un grupo (Xtream)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('permite intercambiar Directo y Películas, conserva xtreamKind y sobrevive al refresco', async () => {
    await seedList('list-x', 'xtream');
    await syncXtream('list-x', 'gen-x1');
    const initial = (await db.lists.get('list-x'))?.counts;
    expect(initial).toMatchObject({ live: 4, movies: 2, series: 2 });

    expect(canOverrideGroup('xtream', 'live', 'movie')).toBe(true);
    expect(canOverrideGroup('xtream', 'live', 'series')).toBe(false);
    expect(canOverrideGroup('m3u-url', 'movie', 'series')).toBe(true);

    const result = await reclassifyGroup({ listId: 'list-x', groupKey: 'deportes', targetKind: 'movie' });
    expect(result.counts).toMatchObject({ live: 3, movies: 3, series: 2, total: 8 });
    const movedItem = (await db.items.where('listId').equals('list-x').toArray()).find(
      (item) => item.xtreamStreamId === '1003',
    );
    expect(movedItem).toMatchObject({
      kind: 'movie',
      groupKey: 'deportes',
      xtreamKind: 'live',
      xtreamStreamId: '1003',
      streamUrl: null,
    });

    // Refresco completo de la lista: el override se aplica en CatalogBuilder.
    await syncXtream('list-x', 'gen-x2');
    expect((await db.lists.get('list-x'))?.counts).toMatchObject({ live: 3, movies: 3, series: 2, total: 8 });
    const movieGroups = await getGroupsByKind('list-x', 'gen-x2', 'movie');
    const deportes = movieGroups.find((group) => group.key === 'deportes');
    expect(deportes).toMatchObject({ kind: 'movie', count: 1 });
    expect((await getGroupsByKind('list-x', 'gen-x2', 'live')).some((group) => group.key === 'deportes')).toBe(false);
    const refreshedItem = (await db.items.where('listId').equals('list-x').toArray()).find(
      (item) => item.xtreamStreamId === '1003',
    );
    expect(refreshedItem).toMatchObject({ kind: 'movie', xtreamKind: 'live' });

    // Las credenciales siguen sin aparecer en el catálogo.
    const serialized = JSON.stringify(
      await db.items.where('listId').equals('list-x').toArray(),
    );
    expect(serialized).not.toContain('secretpass');
    expect(serialized).not.toContain('user123');
  });

  it('no permite convertir series Xtream ni mover grupos Xtream a Series', async () => {
    await seedList('list-x', 'xtream');
    await syncXtream('list-x', 'gen-x1');

    await expect(
      reclassifyGroup({ listId: 'list-x', groupKey: 'series', targetKind: 'movie' }),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
    await expect(
      reclassifyGroup({ listId: 'list-x', groupKey: 'general', targetKind: 'series' }),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });

    expect(await db.overrides.count()).toBe(0);
    expect((await db.lists.get('list-x'))?.counts).toMatchObject({ live: 4, movies: 2, series: 2 });
  });
});

describe('episodios de series Xtream (get_series_info)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('parsea respuestas con temporadas, campos ausentes y formatos variados', () => {
    const parsed = parseXtreamSeriesInfo({
      info: {
        plot: 'Sinopsis',
        cast: 'Reparto',
        genre: 'Drama',
        releaseDate: '2022-03-01',
        rating: '8.1',
        cover: 'http://img/cover.jpg',
      },
      episodes: {
        '2': [
          { id: 20, episode_num: '1', title: 'Segunda T1', container_extension: '.MKV', info: { duration: '50 min', plot: 'Plot 2' } },
        ],
        '1': [
          { id: '10', episode_num: 1, title: 'Piloto', info: { duration: '45 min' } },
          { stream_id: '11', title: '', container_extension: '' },
          { id: '12', season: 1, episode_num: 3, title: 'Tercero', container_extension: 'mp4' },
          { id: '' },
          'no-es-un-objeto',
        ],
      },
    });

    expect(parsed.info).toMatchObject({ plot: 'Sinopsis', cast: 'Reparto', genre: 'Drama', rating: '8.1' });
    expect(parsed.episodes.map((episode) => `${episode.season}x${episode.episode}:${episode.title}:${episode.containerExt}`)).toEqual([
      '1x1:Piloto:mp4',
      '1x2:Episodio 2:mp4',
      '1x3:Tercero:mp4',
      '2x1:Segunda T1:mkv',
    ]);
    expect(parsed.episodes[0]).toMatchObject({ xtreamEpisodeId: '10', duration: '45 min', plot: '' });
    expect(parsed.episodes[1]).toMatchObject({ xtreamEpisodeId: '11', order: 1 });
    expect(parsed.episodes[3]).toMatchObject({ plot: 'Plot 2', duration: '50 min', order: 3 });
  });

  it('rechaza auth=0 y respuestas inválidas; acepta episodios vacíos', () => {
    expect(() => parseXtreamSeriesInfo({ user_info: { auth: 0 } })).toThrowError(
      expect.objectContaining({ code: 'AUTH' }),
    );
    expect(() => parseXtreamSeriesInfo('<html>error</html>')).toThrowError(
      expect.objectContaining({ code: 'INVALID_FORMAT' }),
    );
    expect(() => parseXtreamSeriesInfo([])).toThrowError(
      expect.objectContaining({ code: 'INVALID_FORMAT' }),
    );
    expect(parseXtreamSeriesInfo({ episodes: [] })).toEqual({ episodes: [], info: {} });
    expect(parseXtreamSeriesInfo({ info: { plot: 'Solo ficha' } })).toEqual({
      episodes: [],
      info: { plot: 'Solo ficha' },
    });
  });

  it('carga episodios, actualiza la serie y la caché local sin guardar credenciales', async () => {
    await seedList('list-x', 'xtream');
    await syncXtream('list-x', 'gen-x1');
    const series = (await db.series.where('listId').equals('list-x').toArray())[0]!;
    expect(series.name).toBe('Mi Serie Xtream');
    expect(series.episodeCount).toBe(0);

    const seenRequests: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const outer = new URL(String(input), 'http://localhost');
      const inner = new URL(outer.searchParams.get('url') as string);
      seenRequests.push(`${inner.searchParams.get('action')}:${inner.searchParams.get('series_id')}`);
      return new Response(
        JSON.stringify({
          info: { plot: 'Sinopsis completa', cast: 'Reparto X', genre: 'Drama', releaseDate: '2022-03-01', rating: '8.4' },
          episodes: {
            '1': [
              { id: '5001', episode_num: 1, title: 'El inicio', container_extension: 'mkv', info: { duration: '45 min', plot: 'Empieza' } },
              { id: '5002', episode_num: 2, title: 'La duda', container_extension: 'mkv', info: { duration: '42 min' } },
            ],
            '2': [
              { id: '5003', episode_num: 1, title: 'El regreso', container_extension: 'mp4', info: { duration: '48 min' } },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const list = (await db.lists.get('list-x'))!;
    const loaded = await loadXtreamSeriesEpisodes(
      list,
      series.id,
      { server: 'http://xtream.example:8080', username: 'user123', password: 'secretpass' },
      { fetchImpl },
    );

    expect(seenRequests).toEqual(['get_series_info:3001']);
    expect(loaded.episodes.map((episode) => `${episode.season}x${episode.episode}:${episode.title}:${episode.xtreamEpisodeId}`)).toEqual([
      '1x1:El inicio:5001',
      '1x2:La duda:5002',
      '2x1:El regreso:5003',
    ]);
    expect(loaded.series).toMatchObject({
      episodeCount: 3,
      plot: 'Sinopsis completa',
      cast: 'Reparto X',
      genre: 'Drama',
      rating: '8.4',
    });
    expect(loaded.episodes[0]).toMatchObject({
      streamUrl: null,
      xtreamEpisodeId: '5001',
      containerExt: 'mkv',
      duration: '45 min',
      plot: 'Empieza',
    });

    expect((await db.episodes.where('seriesId').equals(series.id).count())).toBe(3);
    expect((await db.lists.get('list-x'))?.counts.episodes).toBe(3);
    const stored = JSON.stringify({
      series: await db.series.where('listId').equals('list-x').toArray(),
      episodes: await db.episodes.where('listId').equals('list-x').toArray(),
    });
    expect(stored).not.toContain('secretpass');
    expect(stored).not.toContain('user123');

    // Una segunda carga reemplaza los episodios en vez de duplicarlos.
    const second = await loadXtreamSeriesEpisodes(
      (await db.lists.get('list-x'))!,
      series.id,
      { server: 'http://xtream.example:8080', username: 'user123', password: 'secretpass' },
      { fetchImpl },
    );
    expect(second.episodes).toHaveLength(3);
    expect(await db.episodes.where('seriesId').equals(series.id).count()).toBe(3);
    expect((await db.lists.get('list-x'))?.counts.episodes).toBe(3);
  });

  it('Propaga errores de autenticación al cargar episodios', async () => {
    await seedList('list-x', 'xtream');
    await syncXtream('list-x', 'gen-x1');
    const series = (await db.series.where('listId').equals('list-x').toArray())[0]!;
    const list = (await db.lists.get('list-x'))!;

    await expect(
      loadXtreamSeriesEpisodes(
        list,
        series.id,
        { server: 'http://xtream.example:8080', username: 'user123', password: 'mala' },
        {
          fetchImpl: async () =>
            new Response(JSON.stringify({ user_info: { auth: 0 } }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        },
      ),
    ).rejects.toMatchObject({ code: 'AUTH' });
    expect(await db.episodes.where('listId').equals('list-x').count()).toBe(0);
  });
});
