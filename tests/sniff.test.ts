import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_COUNTS, type CatalogItemRecord, type ListRecord } from '../src/domain/models';
import { sniffStreamKind, sniffStreamKindFromSample } from '../src/services/playback/sniffStream';
import {
  needsStreamSniff,
  resolveStream,
} from '../src/services/playback/streamResolver';

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function makeList(): ListRecord {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    id: 'list-1',
    name: 'Lista',
    sourceType: 'm3u-url',
    sourceMeta: {},
    secretRef: null,
    activeGeneration: 'gen-1',
    counts: { ...EMPTY_COUNTS },
    createdAt: now,
    updatedAt: now,
    lastUpdated: now,
    lastError: null,
  };
}

function makeLiveItem(streamUrl: string, overrides: Partial<CatalogItemRecord> = {}): CatalogItemRecord {
  return {
    id: 'item-1',
    listId: 'list-1',
    generation: 'gen-1',
    stableKey: 'm:abc',
    kind: 'live',
    groupId: 'g1',
    groupKey: 'general',
    groupName: 'General',
    name: 'Canal sin extensión',
    nameNorm: 'canal sin extension',
    logo: '',
    tvgId: '',
    tvgName: 'Canal sin extensión',
    streamUrl,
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

describe('detección del tipo real de stream (sonda de contenido)', () => {
  it('reconoce MPEG-TS por Content-Type o por el byte de sincronía 0x47', () => {
    expect(sniffStreamKindFromSample('video/mp2t', new Uint8Array([0x47, 0x40, 0x11]))).toBe('mpegts');
    expect(sniffStreamKindFromSample('video/MP2T; charset=binary', new Uint8Array([0x00]))).toBe('mpegts');
    expect(sniffStreamKindFromSample('application/octet-stream', new Uint8Array([0x47, 0x40]))).toBe(
      'mpegts',
    );
    expect(sniffStreamKindFromSample('', new Uint8Array([0x47]))).toBe('mpegts');
  });

  it('reconoce HLS por Content-Type o por la cabecera #EXTM3U aunque la URL no acabe en .m3u8', () => {
    expect(
      sniffStreamKindFromSample('application/vnd.apple.mpegurl', bytesOf('#EXTM3U\n#EXT-X-VERSION:3')),
    ).toBe('hls');
    expect(sniffStreamKindFromSample('application/x-mpegURL', new Uint8Array(0))).toBe('hls');
    expect(sniffStreamKindFromSample('application/octet-stream', bytesOf('#EXTM3U\n#EXTINF:4,'))).toBe(
      'hls',
    );
    expect(sniffStreamKindFromSample('text/plain', bytesOf('\uFEFF  \n#EXTM3U\n'))).toBe('hls');
  });

  it('reconoce vídeo nativo (MP4/WebM/MKV) por Content-Type o por la firma ftyp', () => {
    expect(sniffStreamKindFromSample('video/mp4', new Uint8Array(0))).toBe('native');
    expect(sniffStreamKindFromSample('video/x-matroska', new Uint8Array(0))).toBe('native');
    expect(sniffStreamKindFromSample('video/webm', new Uint8Array(0))).toBe('native');
    expect(
      sniffStreamKindFromSample('application/octet-stream', bytesOf('\u0000\u0000\u0000\u0018ftypisom')),
    ).toBe('native');
  });

  it('devuelve null si la respuesta es HTML de error o de tipo desconocido', () => {
    expect(sniffStreamKindFromSample('text/html; charset=utf-8', bytesOf('<!doctype html><html>'))).toBeNull();
    expect(sniffStreamKindFromSample('application/json', bytesOf('{"error":"not_found"}'))).toBeNull();
    expect(sniffStreamKindFromSample('application/octet-stream', new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(sniffStreamKindFromSample('', new Uint8Array(0))).toBeNull();
  });

  it('solo marca para inspección los streams nativos sin extensión o con extensión desconocida', () => {
    expect(needsStreamSniff({ type: 'native', extension: null })).toBe(true);
    expect(needsStreamSniff({ type: 'native', extension: 'php' })).toBe(true);
    expect(needsStreamSniff({ type: 'native', extension: 'm3u' })).toBe(true);
    expect(needsStreamSniff({ type: 'native', extension: 'mp4' })).toBe(false);
    expect(needsStreamSniff({ type: 'native', extension: 'mkv' })).toBe(false);
    expect(needsStreamSniff({ type: 'hls', extension: null })).toBe(false);
    expect(needsStreamSniff({ type: 'mpegts', extension: 'ts' })).toBe(false);
  });

  it('permite forzar el motor en resolveStream (MPEG-TS y HLS sin extensión)', () => {
    const list = makeList();
    const item = makeLiveItem('http://stream.example/live/user/pass/2401');
    const target = { kind: 'live' as const, item };

    const automatic = resolveStream({ list, target, options: { proxyBase: '/proxy' } });
    expect(automatic).toMatchObject({ type: 'native', extension: null, live: true });
    expect(needsStreamSniff(automatic)).toBe(true);
    expect(new URL(automatic.url, 'http://localhost').searchParams.get('hls')).toBeNull();

    const forcedTs = resolveStream({
      list,
      target,
      options: { proxyBase: '/proxy', forceType: 'mpegts' },
    });
    expect(forcedTs).toMatchObject({ type: 'mpegts', extension: 'ts', live: true });
    expect(new URL(forcedTs.url, 'http://localhost').searchParams.get('hls')).toBeNull();
    expect(new URL(forcedTs.url, 'http://localhost').searchParams.get('url')).toBe(
      'http://stream.example/live/user/pass/2401',
    );

    const forcedHls = resolveStream({
      list,
      target,
      options: { proxyBase: '/proxy', forceType: 'hls' },
    });
    expect(forcedHls).toMatchObject({ type: 'hls', extension: 'm3u8', live: true });
    expect(new URL(forcedHls.url, 'http://localhost').searchParams.get('hls')).toBe('1');
  });
});

describe('sniffStreamKind a través del proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pide un rango pequeño al proxy y clasifica la respuesta', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(new Uint8Array([0x47, 0x40, 0x11, 0x10]), {
        status: 200,
        headers: { 'content-type': 'video/mp2t' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

    const kind = await sniffStreamKind('/proxy?url=http%3A%2F%2Fstream.example%2Flive%2F2401');
    expect(kind).toBe('mpegts');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/proxy?url=');
    expect((init.headers as Record<string, string>).Range).toBe('bytes=0-4095');
    expect(init.method).toBe('GET');
  });

  it('detecta listas HLS sin extensión en la URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nmedia/playlist.m3u8', {
          status: 200,
          headers: { 'content-type': 'application/vnd.apple.mpegurl' },
        }),
      ) as unknown as typeof fetch,
    );
    expect(await sniffStreamKind('/proxy?url=x')).toBe('hls');
  });

  it('devuelve null ante errores HTTP o de red sin lanzar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error', { status: 502 })) as unknown as typeof fetch,
    );
    expect(await sniffStreamKind('/proxy?url=x')).toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('NetworkError');
      }) as unknown as typeof fetch,
    );
    expect(await sniffStreamKind('/proxy?url=x')).toBeNull();
  });

  it('respeta la señal de cancelación externa', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn(async () => {
      throw new DOMException('Aborted', 'AbortError');
    });
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    expect(await sniffStreamKind('/proxy?url=x', { signal: controller.signal })).toBeNull();
  });
});
