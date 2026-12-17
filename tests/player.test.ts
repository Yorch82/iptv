import { describe, expect, it } from 'vitest';
import { EMPTY_COUNTS, type CatalogItemRecord, type EpisodeRecord, type ListRecord } from '../src/domain/models';
import {
  detectStreamType,
  extensionFromUrl,
  resolveStream,
} from '../src/services/playback/streamResolver';

function makeList(overrides: Partial<ListRecord> = {}): ListRecord {
  return {
    id: 'list-1',
    name: 'Lista de prueba',
    sourceType: 'm3u-url',
    sourceMeta: {},
    secretRef: 'list:list-1',
    activeGeneration: 'gen-1',
    counts: { ...EMPTY_COUNTS },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
    lastError: null,
    ...overrides,
  };
}

function makeItem(overrides: Partial<CatalogItemRecord> = {}): CatalogItemRecord {
  return {
    stableKey: 'item-1',
    id: 'item-1',
    listId: 'list-1',
    generation: 'gen-1',
    kind: 'movie',
    groupId: 'group-1',
    groupKey: 'grupo',
    groupName: 'Grupo',
    name: 'Título de prueba',
    nameNorm: 'titulo de prueba',
    logo: '',
    tvgId: '',
    tvgName: '',
    streamUrl: null,
    xtreamStreamId: null,
    xtreamKind: null,
    containerExt: null,
    rating: null,
    httpUserAgent: '',
    httpReferrer: '',
    order: 0,
    ...overrides,
  };
}

function makeEpisode(overrides: Partial<EpisodeRecord> = {}): EpisodeRecord {
  return {
    stableKey: 'episode-1',
    id: 'episode-1',
    listId: 'list-1',
    generation: 'gen-1',
    seriesId: 'series-1',
    season: 1,
    episode: 1,
    title: 'Piloto',
    streamUrl: null,
    xtreamEpisodeId: null,
    containerExt: null,
    duration: null,
    plot: '',
    httpUserAgent: '',
    httpReferrer: '',
    order: 0,
    ...overrides,
  };
}

describe('detección del tipo de stream', () => {
  it('clasifica por extensión y por pista de contenedor', () => {
    expect(detectStreamType('http://cdn.example/live/master.m3u8?token=abc')).toEqual({ type: 'hls', extension: 'm3u8' });
    expect(detectStreamType('http://cdn.example/live/123.ts')).toEqual({ type: 'mpegts', extension: 'ts' });
    expect(detectStreamType('http://cdn.example/movie/1.mp4')).toEqual({ type: 'native', extension: 'mp4' });
    expect(detectStreamType('http://cdn.example/movie/1.mkv')).toEqual({ type: 'native', extension: 'mkv' });
    expect(detectStreamType('http://cdn.example/stream', 'm3u8')).toEqual({ type: 'hls', extension: 'm3u8' });
    expect(detectStreamType('http://cdn.example/stream', '.TS')).toEqual({ type: 'mpegts', extension: 'ts' });
    expect(detectStreamType('http://cdn.example/stream')).toEqual({ type: 'native', extension: null });
    expect(extensionFromUrl('http://cdn.example/a/b.MKV?token=1#frag')).toBe('mkv');
  });
});

describe('resolución de streams M3U', () => {
  it('envía MP4, HLS y MPEG-TS a través del proxy con el motor adecuado', () => {
    const list = makeList();

    const movie = resolveStream({
      list,
      target: { kind: 'movie', item: makeItem({ streamUrl: 'http://cdn.example/movie/1.mp4?token=abc' }) },
      options: { token: 'proxy-token' },
    });
    const movieProxy = new URL(movie.url, 'http://localhost');
    expect(movieProxy.pathname).toBe('/proxy');
    expect(movieProxy.searchParams.get('url')).toBe('http://cdn.example/movie/1.mp4?token=abc');
    expect(movieProxy.searchParams.get('token')).toBe('proxy-token');
    expect(movieProxy.searchParams.get('hls')).toBeNull();
    expect(movie).toMatchObject({ type: 'native', live: false, extension: 'mp4', displayOrigin: 'cdn.example' });

    const hls = resolveStream({
      list,
      target: { kind: 'live', item: makeItem({ kind: 'live', streamUrl: 'http://cdn.example/live/master.m3u8?token=xyz' }) },
    });
    const hlsProxy = new URL(hls.url, 'http://localhost');
    expect(hlsProxy.searchParams.get('hls')).toBe('1');
    expect(hls).toMatchObject({ type: 'hls', live: true, extension: 'm3u8' });

    const ts = resolveStream({
      list,
      target: { kind: 'live', item: makeItem({ kind: 'live', streamUrl: 'http://cdn.example/live/123.ts' }) },
    });
    expect(ts).toMatchObject({ type: 'mpegts', live: true, extension: 'ts' });
    expect(ts.url).not.toContain('hls=');
  });

  it('propaga User-Agent y Referer de la lista M3U al proxy', () => {
    const result = resolveStream({
      list: makeList(),
      target: {
        kind: 'live',
        item: makeItem({
          kind: 'live',
          streamUrl: 'http://cdn.example/live/123.ts',
          httpUserAgent: 'MiAgente/2.0',
          httpReferrer: 'http://ref.example/pagina',
        }),
      },
    });
    const proxy = new URL(result.url, 'http://localhost');
    expect(proxy.searchParams.get('ua')).toBe('MiAgente/2.0');
    expect(proxy.searchParams.get('ref')).toBe('http://ref.example/pagina');
  });

  it('rechaza elementos sin URL y protocolos no soportados sin filtrar la URL en el error', () => {
    expect(() =>
      resolveStream({ list: makeList(), target: { kind: 'movie', item: makeItem({ streamUrl: null }) } }),
    ).toThrowError(expect.objectContaining({ code: 'UNKNOWN' }));

    let caught: unknown;
    try {
      resolveStream({
        list: makeList(),
        target: { kind: 'live', item: makeItem({ kind: 'live', streamUrl: 'udp://@239.0.0.1:1234?token=secreto' }) },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'UNKNOWN' });
    expect((caught as Error).message).not.toContain('secreto');
    expect((caught as Error).message).not.toContain('239.0.0.1');
  });
});

describe('resolución de streams Xtream', () => {
  const secret = {
    server: 'http://xtream.example:8080/',
    username: 'user name',
    password: 'p@ss&word',
  };

  it('construye la URL de película Xtream a través del proxy sin guardar credenciales en el resultado visible', () => {
    const result = resolveStream({
      list: makeList({ sourceType: 'xtream' }),
      target: {
        kind: 'movie',
        item: makeItem({
          kind: 'movie',
          streamUrl: null,
          xtreamStreamId: '201',
          xtreamKind: 'movie',
          containerExt: 'mkv',
        }),
      },
      secret,
    });
    const proxy = new URL(result.url, 'http://localhost');
    expect(proxy.pathname).toBe('/proxy');
    expect(proxy.searchParams.get('url')).toBe(
      'http://xtream.example:8080/movie/user%20name/p%40ss%26word/201.mkv',
    );
    expect(result).toMatchObject({
      type: 'native',
      live: false,
      extension: 'mkv',
      displayOrigin: 'xtream.example:8080',
    });
    expect(result.displayOrigin).not.toContain('p@ss');
  });

  it('respeta xtreamKind cuando un grupo se ha reclasificado', () => {
    // Un canal en directo movido manualmente a Películas sigue usando /live/…ts.
    const liveMovedToMovie = resolveStream({
      list: makeList({ sourceType: 'xtream' }),
      target: {
        kind: 'movie',
        item: makeItem({
          kind: 'movie',
          xtreamStreamId: '1003',
          xtreamKind: 'live',
          containerExt: 'ts',
        }),
      },
      secret,
    });
    expect(new URL(liveMovedToMovie.url, 'http://localhost').searchParams.get('url')).toContain(
      '/live/user%20name/p%40ss%26word/1003.ts',
    );
    expect(liveMovedToMovie).toMatchObject({ type: 'mpegts', live: true });

    // Una película movida a Directo sigue usando /movie/…mp4 (VOD, con barra de progreso).
    const movieMovedToLive = resolveStream({
      list: makeList({ sourceType: 'xtream' }),
      target: {
        kind: 'live',
        item: makeItem({
          kind: 'live',
          xtreamStreamId: '2001',
          xtreamKind: 'movie',
          containerExt: 'mp4',
        }),
      },
      secret,
    });
    expect(new URL(movieMovedToLive.url, 'http://localhost').searchParams.get('url')).toContain(
      '/movie/user%20name/p%40ss%26word/2001.mp4',
    );
    expect(movieMovedToLive).toMatchObject({ type: 'native', live: false });
  });

  it('construye la URL de un episodio Xtream con su xtreamEpisodeId y extensión', () => {
    const result = resolveStream({
      list: makeList({ sourceType: 'xtream' }),
      target: {
        kind: 'episode',
        episode: makeEpisode({ xtreamEpisodeId: '5003', containerExt: 'mp4' }),
      },
      secret,
    });
    expect(new URL(result.url, 'http://localhost').searchParams.get('url')).toBe(
      'http://xtream.example:8080/series/user%20name/p%40ss%26word/5003.mp4',
    );
    expect(result).toMatchObject({ type: 'native', live: false, extension: 'mp4' });
  });

  it('exige la caja fuerte para Xtream y falla claro si faltan identificadores', () => {
    const list = makeList({ sourceType: 'xtream' });
    expect(() =>
      resolveStream({
        list,
        target: {
          kind: 'movie',
          item: makeItem({ xtreamStreamId: '201', xtreamKind: 'movie', containerExt: 'mp4' }),
        },
        secret: null,
      }),
    ).toThrowError(expect.objectContaining({ code: 'VAULT_LOCKED' }));

    expect(() =>
      resolveStream({
        list,
        target: { kind: 'episode', episode: makeEpisode({ xtreamEpisodeId: null }) },
        secret,
      }),
    ).toThrowError(expect.objectContaining({ code: 'UNKNOWN' }));
  });
});
