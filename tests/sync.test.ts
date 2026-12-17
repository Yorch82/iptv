import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/data/db/database';
import { EMPTY_COUNTS, type ListRecord } from '../src/domain/models';
import { decodePlaylistBytes, runSyncJob } from '../src/services/sync/syncEngine';
import type { SyncJob, SyncProgress, SyncSource } from '../src/services/sync/types';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixtureText = readFileSync(path.join(fixturesDir, 'realista.m3u'), 'utf8');
const FIXED_DATE = new Date('2026-01-02T03:04:05.000Z');

const EXPECTED_FIXTURE_COUNTS = {
  live: 4,
  movies: 2,
  series: 2,
  episodes: 2,
  total: 8,
  groups: 6,
};

async function resetDb(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
}

async function seedList(id = 'list-1', sourceType: ListRecord['sourceType'] = 'm3u-url'): Promise<void> {
  const now = '2026-01-01T00:00:00.000Z';
  const record: ListRecord = {
    id,
    name: 'Lista de prueba',
    sourceType,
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

function makeJob(source: SyncSource, overrides: { listId?: string; generation?: string; jobId?: string } = {}): SyncJob {
  return {
    jobId: overrides.jobId ?? `job-${overrides.generation ?? 'gen-1'}`,
    listId: overrides.listId ?? 'list-1',
    generation: overrides.generation ?? 'gen-1',
    source,
  };
}

function textResponse(
  body: string,
  init: {
    status?: number;
    contentType?: string;
    chunkSize?: number;
    headers?: Record<string, string>;
  } = {},
): Response {
  const bytes = new TextEncoder().encode(body);
  const headers = new Headers({
    'content-type': init.contentType ?? 'audio/x-mpegurl; charset=utf-8',
    'content-length': String(bytes.length),
    ...init.headers,
  });
  if (init.chunkSize) {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += init.chunkSize!) {
          controller.enqueue(bytes.slice(i, i + init.chunkSize!));
        }
        controller.close();
      },
    });
    return new Response(stream, { status: init.status ?? 200, headers });
  }
  return new Response(bytes, { status: init.status ?? 200, headers });
}

function base64Json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('sincronización M3U por URL', () => {
  beforeEach(resetDb);

  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('descarga en streaming, clasifica, agrupa series y activa la nueva generación', async () => {
    await seedList();
    let capturedOuter: URL | null = null;
    const fetchImpl: typeof fetch = async (input) => {
      capturedOuter = new URL(String(input), 'http://localhost');
      return textResponse(fixtureText, { chunkSize: 11 });
    };
    const progress: SyncProgress[] = [];

    const result = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u?token=abc' }),
      (event) => progress.push(event),
      { fetchImpl, now: () => FIXED_DATE },
    );

    expect(result.counts).toEqual(EXPECTED_FIXTURE_COUNTS);
    expect(result.generation).toBe('gen-1');

    expect(capturedOuter).not.toBeNull();
    const outer = capturedOuter as unknown as URL;
    expect(outer.pathname).toBe('/proxy');
    expect(outer.searchParams.get('mode')).toBe('list');
    expect(outer.searchParams.get('url')).toBe('http://lista.example/playlist.m3u?token=abc');

    expect(progress[0]?.phase).toBe('prepare');
    expect(progress.at(-1)).toMatchObject({ phase: 'done', percent: 100 });
    expect(progress.some((event) => event.phase === 'parse')).toBe(true);
    expect(progress.some((event) => event.phase === 'save')).toBe(true);
    for (const event of progress) {
      if (event.percent !== null) {
        expect(event.percent).toBeGreaterThanOrEqual(0);
        expect(event.percent).toBeLessThanOrEqual(100);
      }
    }

    const list = await db.lists.get('list-1');
    expect(list?.activeGeneration).toBe('gen-1');
    expect(list?.counts).toEqual(EXPECTED_FIXTURE_COUNTS);
    expect(list?.lastUpdated).toBe(FIXED_DATE.toISOString());
    expect(list?.lastError).toBeNull();

    const groups = await db.groups.where('listId').equals('list-1').toArray();
    const groupSummary = Object.fromEntries(groups.map((group) => [group.name, { kind: group.kind, count: group.count }]));
    expect(groupSummary).toEqual({
      General: { kind: 'live', count: 1 },
      'Películas, Acción': { kind: 'movie', count: 1 },
      'Series HD': { kind: 'series', count: 2 },
      Deportes: { kind: 'live', count: 1 },
      'Cine | Clásicos': { kind: 'movie', count: 1 },
      'Sin grupo': { kind: 'live', count: 2 },
    });
    expect(groups.every((group) => group.id.includes('gen-1'))).toBe(true);

    const items = await db.items.where('listId').equals('list-1').toArray();
    expect(items).toHaveLength(6);
    expect(items.filter((item) => item.kind === 'live')).toHaveLength(4);
    expect(items.filter((item) => item.kind === 'movie')).toHaveLength(2);

    const canalUno = items.find((item) => item.name === 'Canal Uno HD');
    expect(canalUno).toMatchObject({
      kind: 'live',
      groupName: 'General',
      tvgId: 'canal.uno',
      logo: 'http://img.example.invalid/uno.png',
      streamUrl: 'http://stream.example.invalid/live/user/pass/1001.ts',
      xtreamStreamId: null,
    });

    const clasico = items.find((item) => item.name === 'Clásico (1984) 1080p');
    expect(clasico).toMatchObject({
      kind: 'movie',
      groupName: 'Cine | Clásicos',
      streamUrl: 'http://stream.example.invalid/movie/user/pass/2007.mkv',
      httpUserAgent: 'OtroAgente/2.0',
      httpReferrer: 'http://ref.example.invalid/cine',
    });
    const evento = items.find((item) => item.name === 'Evento especial');
    expect(evento).toMatchObject({
      kind: 'live',
      httpUserAgent: 'ButacaTest/1.0',
      httpReferrer: 'http://ref.example.invalid/deportes',
    });

    const series = await db.series.where('listId').equals('list-1').toArray();
    expect(series).toHaveLength(2);
    expect(series.map((row) => row.name).sort()).toEqual(['Mi Serie', 'Serie Sola']);
    const miSerie = series.find((row) => row.name === 'Mi Serie');
    expect(miSerie).toMatchObject({ groupName: 'Series HD', episodeCount: 1, xtreamSeriesId: null });

    const episodes = await db.episodes.where('listId').equals('list-1').toArray();
    expect(episodes).toHaveLength(2);
    const episodio = episodes.find((row) => row.seriesId === miSerie?.id);
    expect(episodio).toMatchObject({
      season: 1,
      episode: 2,
      title: 'El regreso',
      streamUrl: 'http://stream.example.invalid/series/user/pass/3003.mkv',
    });
    const serieSola = series.find((row) => row.name === 'Serie Sola');
    const episodioSuelto = episodes.find((row) => row.seriesId === serieSola?.id);
    expect(episodioSuelto).toMatchObject({ season: 1, episode: 1, title: 'Episodio 1' });
  });

  it('propaga el token opcional del proxy sin guardarlo en la lista ni en el catálogo', async () => {
    await seedList();
    const seenTokens: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const outer = new URL(String(input), 'http://localhost');
      seenTokens.push(outer.searchParams.get('token') ?? '');
      return textResponse(fixtureText, { chunkSize: 4096 });
    };
    await runSyncJob(
      { ...makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u' }), proxyToken: 'tok-proxy-123' },
      () => undefined,
      { fetchImpl },
    );
    expect(seenTokens).toEqual(['tok-proxy-123']);
    const stored = JSON.stringify(await db.lists.get('list-1')) + JSON.stringify(await db.items.where('listId').equals('list-1').toArray());
    expect(stored).not.toContain('tok-proxy-123');
  });

  it('reproduce el mismo catálogo con chunks de 3 bytes (UTF-8 y líneas partidas)', async () => {
    await seedList();
    const fetchImpl: typeof fetch = async () => textResponse(fixtureText, { chunkSize: 3 });
    const result = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u' }),
      () => undefined,
      { fetchImpl },
    );
    expect(result.counts).toEqual(EXPECTED_FIXTURE_COUNTS);
    const episodes = await db.episodes.where('listId').equals('list-1').toArray();
    expect(episodes).toHaveLength(2);
    expect(episodes.some((episode) => episode.title === 'El regreso')).toBe(true);
  });

  it('si un refresco falla, conserva la caché anterior y registra el error', async () => {
    await seedList();
    const okFetch: typeof fetch = async () => textResponse(fixtureText, { chunkSize: 256 });
    await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u' }),
      () => undefined,
      { fetchImpl: okFetch, now: () => FIXED_DATE },
    );

    const failingFetch: typeof fetch = async () => new Response('', { status: 404 });
    await expect(
      runSyncJob(
        makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u' }, { generation: 'gen-2' }),
        () => undefined,
        { fetchImpl: failingFetch },
      ),
    ).rejects.toMatchObject({ code: 'HTTP', status: 404 });

    let list = await db.lists.get('list-1');
    expect(list?.activeGeneration).toBe('gen-1');
    expect(list?.counts).toEqual(EXPECTED_FIXTURE_COUNTS);
    expect(list?.lastUpdated).toBe(FIXED_DATE.toISOString());
    expect(list?.lastError?.code).toBe('HTTP');
    expect(list?.lastError?.message).toContain('404');
    expect(await db.items.where('[listId+generation]').equals(['list-1', 'gen-1']).count()).toBe(6);
    expect(await db.items.where('[listId+generation]').equals(['list-1', 'gen-2']).count()).toBe(0);
    expect(await db.episodes.where('[listId+generation]').equals(['list-1', 'gen-2']).count()).toBe(0);

    // Un refresco posterior con éxito sustituye la generación antigua y limpia la anterior.
    await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u' }, { generation: 'gen-3' }),
      () => undefined,
      { fetchImpl: okFetch },
    );
    list = await db.lists.get('list-1');
    expect(list?.activeGeneration).toBe('gen-3');
    expect(list?.lastError).toBeNull();
    expect(await db.items.where('[listId+generation]').equals(['list-1', 'gen-1']).count()).toBe(0);
    expect(await db.items.where('[listId+generation]').equals(['list-1', 'gen-3']).count()).toBe(6);
    expect(await db.series.where('[listId+generation]').equals(['list-1', 'gen-1']).count()).toBe(0);
    expect(await db.series.where('[listId+generation]').equals(['list-1', 'gen-3']).count()).toBe(2);
    expect(await db.groups.where('[listId+generation]').equals(['list-1', 'gen-1']).count()).toBe(0);
  });

  it('aplica la corrección manual de categoría de un grupo', async () => {
    await seedList();
    await db.overrides.put({
      id: 'list-1|peliculas-accion',
      listId: 'list-1',
      groupKey: 'peliculas-accion',
      groupName: 'Películas, Acción',
      kind: 'live',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const fetchImpl: typeof fetch = async () => textResponse(fixtureText, { chunkSize: 512 });
    const result = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/playlist.m3u' }),
      () => undefined,
      { fetchImpl },
    );

    expect(result.counts).toEqual({ live: 5, movies: 1, series: 2, episodes: 2, total: 8, groups: 6 });
    const items = await db.items.where('listId').equals('list-1').toArray();
    const entry = items.find((item) => item.name === 'Dos: La Película (2021)');
    expect(entry?.kind).toBe('live');
    expect(entry?.groupName).toBe('Películas, Acción');
  });

  it('maneja errores de red, timeout, HTTP y formato inválido sin tocar la caché', async () => {
    await seedList();

    const networkError = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/privada.m3u?token=SECRETO' }),
      () => undefined,
      {
        fetchImpl: async () => {
          throw new TypeError('fetch failed');
        },
      },
    ).catch((error: unknown) => error);
    expect(networkError).toMatchObject({ code: 'NETWORK' });
    expect((networkError as Error).message).not.toContain('SECRETO');
    expect((networkError as Error).message).not.toContain('lista.example');

    let capturedSignal: AbortSignal | null | undefined;
    const timeoutError = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/lenta.m3u' }),
      () => undefined,
      {
        headerTimeoutMs: 25,
        fetchImpl: (_input, init) => {
          capturedSignal = init?.signal;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          });
        },
      },
    ).catch((error: unknown) => error);
    expect(timeoutError).toMatchObject({ code: 'TIMEOUT' });
    expect(capturedSignal?.aborted).toBe(true);

    const htmlError = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/caida.m3u' }),
      () => undefined,
      { fetchImpl: async () => textResponse('<html>Error</html>', { contentType: 'text/html' }) },
    ).catch((error: unknown) => error);
    expect(htmlError).toMatchObject({ code: 'INVALID_FORMAT' });
    expect((htmlError as Error).message).toContain('HTML');

    const htmlDisguisedError = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/caida2.m3u' }),
      () => undefined,
      { fetchImpl: async () => textResponse('<!DOCTYPE html><html>Error</html>', { contentType: 'text/plain' }) },
    ).catch((error: unknown) => error);
    expect(htmlDisguisedError).toMatchObject({ code: 'INVALID_FORMAT' });

    const emptyError = await runSyncJob(
      makeJob({ type: 'm3u-url', url: 'http://lista.example/vacia.m3u' }),
      () => undefined,
      { fetchImpl: async () => textResponse('#EXTM3U\n#EXTINF:-1,Sin URL\n') },
    ).catch((error: unknown) => error);
    expect(emptyError).toMatchObject({ code: 'INVALID_FORMAT' });

    const list = await db.lists.get('list-1');
    expect(list?.activeGeneration).toBeNull();
    expect(list?.lastError?.code).toBe('INVALID_FORMAT');
    expect(await db.items.where('listId').equals('list-1').count()).toBe(0);
  });
});

describe('sincronización M3U por archivo local', () => {
  beforeEach(resetDb);

  it('lee un File, decodifica UTF-8/Windows-1252 y aplica el mismo pipeline', async () => {
    await seedList('list-file', 'm3u-file');
    const file = new File([fixtureText], 'mi-lista.m3u', { type: 'audio/x-mpegurl' });
    const progress: SyncProgress[] = [];

    const result = await runSyncJob(
      makeJob({ type: 'm3u-file', file }, { listId: 'list-file', generation: 'gen-file' }),
      (event) => progress.push(event),
      { now: () => FIXED_DATE },
    );

    expect(result.counts).toEqual(EXPECTED_FIXTURE_COUNTS);
    const list = await db.lists.get('list-file');
    expect(list?.activeGeneration).toBe('gen-file');
    expect(list?.counts.series).toBe(2);
    expect(progress.some((event) => event.phase === 'parse')).toBe(true);
    expect(progress.at(-1)?.phase).toBe('done');

    const latin1 = Uint8Array.from([
      0x23, 0x45, 0x58, 0x54, 0x4d, 0x33, 0x55, 0x0a, 0x23, 0x45, 0x58, 0x54, 0x49, 0x4e, 0x46, 0x3a,
      0x2d, 0x31, 0x2c, 0x50, 0x65, 0x6c, 0xed, 0x63, 0x75, 0x6c, 0x61,
    ]);
    expect(decodePlaylistBytes(latin1)).toContain('Película');
    expect(decodePlaylistBytes(new TextEncoder().encode('\uFEFF#EXTM3U\n'))).toBe('#EXTM3U\n');
  });

  it('rechaza un archivo vacío con INVALID_FORMAT', async () => {
    await seedList('list-file', 'm3u-file');
    const empty = new File([''], 'vacia.m3u', { type: 'audio/x-mpegurl' });
    await expect(
      runSyncJob(makeJob({ type: 'm3u-file', file: empty }, { listId: 'list-file' }), () => undefined),
    ).rejects.toMatchObject({ code: 'INVALID_FORMAT' });
    expect((await db.lists.get('list-file'))?.lastError?.code).toBe('INVALID_FORMAT');
  });
});

describe('sincronización Xtream Codes', () => {
  beforeEach(resetDb);

  const account = { user_info: { auth: 1, username: 'user123', password: 'secretpass' } };
  const liveCategories = [
    { category_id: '1', category_name: 'Noticias' },
    { category_id: '2', category_name: 'Vacía' },
  ];
  const liveStreams = [
    { stream_id: 101, name: 'Canal 24', stream_icon: 'http://img/24.png', category_id: '1', epg_channel_id: 'c24' },
    { stream_id: '102', name: 'Canal raro', category_id: '99' },
  ];
  const vodCategories = [{ category_id: '10', category_name: 'Películas' }];
  const vodStreams = [
    { stream_id: 201, name: 'Matrix', stream_icon: 'http://img/m.jpg', category_id: '10', container_extension: 'mkv', rating: '8.7' },
  ];
  const seriesCategories = [{ category_id: '20', category_name: 'Series' }];
  const seriesRows = [
    {
      series_id: 301,
      name: 'Breaking Bad',
      cover: 'http://img/bb.jpg',
      plot: 'Un profesor de química…',
      genre: 'Drama',
      releaseDate: '2008-01-20',
      rating: '9.5',
      category_id: '20',
    },
  ];

  function xtreamFetch(overrides: Record<string, unknown> = {}): typeof fetch {
    return async (input) => {
      const outer = new URL(String(input), 'http://localhost');
      expect(outer.pathname).toBe('/proxy');
      expect(outer.searchParams.get('mode')).toBe('list');
      const targetParam = outer.searchParams.get('url');
      expect(targetParam).toBeTruthy();
      const inner = new URL(targetParam as string);
      expect(inner.pathname).toBe('/player_api.php');
      expect(inner.searchParams.get('username')).toBe('user123');
      expect(inner.searchParams.get('password')).toBe('secretpass');

      const action = inner.searchParams.get('action') ?? '';
      const responses: Record<string, unknown> = {
        '': account,
        get_live_categories: liveCategories,
        get_vod_categories: vodCategories,
        get_series_categories: seriesCategories,
        get_live_streams: liveStreams,
        get_vod_streams: vodStreams,
        get_series: seriesRows,
        ...overrides,
      };
      return base64Json(responses[action]);
    };
  }

  it('usa los endpoints Xtream, normaliza categorías y no persiste credenciales en el catálogo', async () => {
    await seedList('list-xtream', 'xtream');
    const actions: string[] = [];
    const wrapped = xtreamFetch();
    const fetchImpl: typeof fetch = async (input, init) => {
      const outer = new URL(String(input), 'http://localhost');
      const inner = new URL(outer.searchParams.get('url') as string);
      actions.push(inner.searchParams.get('action') ?? '(cuenta)');
      return wrapped(input, init);
    };
    const progress: SyncProgress[] = [];

    const result = await runSyncJob(
      makeJob(
        { type: 'xtream', server: 'http://xtream.example:8080/', username: 'user123', password: 'secretpass' },
        { listId: 'list-xtream', generation: 'gen-x' },
      ),
      (event) => progress.push(event),
      { fetchImpl, now: () => FIXED_DATE },
    );

    expect(result.counts).toEqual({ live: 2, movies: 1, series: 1, episodes: 0, total: 4, groups: 4 });
    expect(actions).toEqual([
      '(cuenta)',
      'get_live_categories',
      'get_vod_categories',
      'get_series_categories',
      'get_live_streams',
      'get_vod_streams',
      'get_series',
    ]);
    expect(progress.at(-1)).toMatchObject({ phase: 'done', percent: 100 });

    const list = await db.lists.get('list-xtream');
    expect(list?.activeGeneration).toBe('gen-x');
    expect(list?.lastError).toBeNull();

    const groups = await db.groups.where('listId').equals('list-xtream').toArray();
    expect(groups.map((group) => `${group.kind}:${group.name}:${group.count}`).sort()).toEqual(
      ['live:Noticias:1', 'live:Sin categoría:1', 'movie:Películas:1', 'series:Series:1'].sort(),
    );

    const items = await db.items.where('listId').equals('list-xtream').toArray();
    expect(items).toHaveLength(3);
    const live = items.find((item) => item.xtreamStreamId === '101');
    expect(live).toMatchObject({
      kind: 'live',
      name: 'Canal 24',
      groupName: 'Noticias',
      tvgId: 'c24',
      streamUrl: null,
      containerExt: 'ts',
    });
    expect(items.find((item) => item.xtreamStreamId === '102')?.groupName).toBe('Sin categoría');
    const movie = items.find((item) => item.kind === 'movie');
    expect(movie).toMatchObject({
      name: 'Matrix',
      xtreamStreamId: '201',
      containerExt: 'mkv',
      rating: '8.7',
      streamUrl: null,
      groupName: 'Películas',
    });

    const series = await db.series.where('listId').equals('list-xtream').toArray();
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({
      name: 'Breaking Bad',
      xtreamSeriesId: '301',
      groupName: 'Series',
      cover: 'http://img/bb.jpg',
      episodeCount: 0,
    });

    // Las credenciales de la cuenta nunca se guardan en el catálogo.
    const serialized = JSON.stringify({ items, series, groups });
    expect(serialized).not.toContain('secretpass');
    expect(serialized).not.toContain('user123');
  });

  it('detecta credenciales inválidas (auth=0 y HTTP 401)', async () => {
    await seedList('list-xtream', 'xtream');
    const source: SyncSource = {
      type: 'xtream',
      server: 'http://xtream.example:8080',
      username: 'user123',
      password: 'mala',
    };

    await expect(
      runSyncJob(makeJob(source, { listId: 'list-xtream', generation: 'gen-a' }), () => undefined, {
        fetchImpl: async () => base64Json({ user_info: { auth: 0 } }),
      }),
    ).rejects.toMatchObject({ code: 'AUTH' });

    await expect(
      runSyncJob(makeJob(source, { listId: 'list-xtream', generation: 'gen-b' }), () => undefined, {
        fetchImpl: async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
      }),
    ).rejects.toMatchObject({ code: 'AUTH' });

    const list = await db.lists.get('list-xtream');
    expect(list?.activeGeneration).toBeNull();
    expect(list?.lastError?.code).toBe('AUTH');
    expect(await db.items.where('listId').equals('list-xtream').count()).toBe(0);
  });

  it('rechaza respuestas que no son JSON válido o tienen formato inesperado', async () => {
    await seedList('list-xtream', 'xtream');
    const source: SyncSource = {
      type: 'xtream',
      server: 'http://xtream.example:8080',
      username: 'user123',
      password: 'secretpass',
    };

    await expect(
      runSyncJob(makeJob(source, { listId: 'list-xtream', generation: 'gen-html' }), () => undefined, {
        fetchImpl: async () => new Response('<html>Cloudflare</html>', { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_FORMAT' });

    const wrapped = xtreamFetch({ get_live_streams: { unexpected: 'object' } });
    await expect(
      runSyncJob(makeJob(source, { listId: 'list-xtream', generation: 'gen-shape' }), () => undefined, {
        fetchImpl: wrapped,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_FORMAT' });
  });
});
