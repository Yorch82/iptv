import { describe, expect, it } from 'vitest';
import { rewriteHlsPlaylist, type HlsUriKind } from '../server/hlsRewrite';
import { formatAccessLog, isHttpUrlString, sanitizeHeaderValue } from '../server/security';

function makeMapper() {
  const calls: Array<{ url: string; kind: HlsUriKind }> = [];
  const mapUrl = (absoluteUrl: string, kind: HlsUriKind): string => {
    calls.push({ url: absoluteUrl, kind });
    return `/proxy?url=${encodeURIComponent(absoluteUrl)}${kind === 'variant' ? '&hls=1' : ''}`;
  };
  return { calls, mapUrl };
}

describe('reescritura de playlists HLS', () => {
  it('reescribe un master playlist: variantes, pistas alternativa y rutas relativas', () => {
    const playlist = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Español",URI="audio/es.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1280000,AUDIO="audio"
baja/playlist.m3u8?token=abc
#EXT-X-STREAM-INF:BANDWIDTH=2560000
https://cdn.example.com/alta/playlist.m3u8
`;
    const { calls, mapUrl } = makeMapper();
    const out = rewriteHlsPlaylist(playlist, 'https://origin.example/live/master.m3u8?x=1', mapUrl);
    const lines = out.split('\n');

    expect(lines[0]).toBe('#EXTM3U');
    expect(lines[2]).toContain(
      `URI="/proxy?url=${encodeURIComponent('https://origin.example/live/audio/es.m3u8')}&hls=1"`,
    );
    expect(lines[4]).toBe(
      `/proxy?url=${encodeURIComponent('https://origin.example/live/baja/playlist.m3u8?token=abc')}&hls=1`,
    );
    expect(lines[6]).toBe(
      `/proxy?url=${encodeURIComponent('https://cdn.example.com/alta/playlist.m3u8')}&hls=1`,
    );

    expect(calls).toEqual([
      { url: 'https://origin.example/live/audio/es.m3u8', kind: 'variant' },
      { url: 'https://origin.example/live/baja/playlist.m3u8?token=abc', kind: 'variant' },
      { url: 'https://cdn.example.com/alta/playlist.m3u8', kind: 'variant' },
    ]);
  });

  it('reescribe un media playlist: segmentos, claves, init map y partes', () => {
    const playlist = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-KEY:METHOD=AES-128,URI="keys/k1.key",IV=0x1234
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
seg-001.ts
#EXTINF:6.0,
https://seg.example/seg-002.ts?token=xyz&a=1
#EXT-X-PART:DURATION=1.0,URI="part-003.m4s"
#EXT-X-ENDLIST
`;
    const { calls, mapUrl } = makeMapper();
    const out = rewriteHlsPlaylist(playlist, 'https://origin.example/vod/123/index.m3u8?auth=1', mapUrl);

    expect(out).toContain(
      `#EXT-X-KEY:METHOD=AES-128,URI="/proxy?url=${encodeURIComponent('https://origin.example/vod/123/keys/k1.key')}",IV=0x1234`,
    );
    expect(out).toContain(
      `#EXT-X-MAP:URI="/proxy?url=${encodeURIComponent('https://origin.example/vod/123/init.mp4')}"`,
    );
    expect(out).toContain(`/proxy?url=${encodeURIComponent('https://origin.example/vod/123/seg-001.ts')}`);
    expect(out).toContain(
      `/proxy?url=${encodeURIComponent('https://seg.example/seg-002.ts?token=xyz&a=1')}`,
    );
    expect(out).toContain(
      `#EXT-X-PART:DURATION=1.0,URI="/proxy?url=${encodeURIComponent('https://origin.example/vod/123/part-003.m4s')}"`,
    );
    expect(calls.every((call) => call.kind === 'segment' || call.kind === 'uri')).toBe(true);
    expect(calls.some((call) => call.kind === 'variant')).toBe(false);
  });

  it('no toca esquemas no HTTP (data:, skd:) ni líneas sin URI', () => {
    const playlist = `#EXTM3U
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://asset-1"
#EXT-X-SESSION-DATA:DATA-ID="com.example.title",URI="data:text/plain;base64,SG9sYQ=="
#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z
#EXTINF:4,
segmento.ts
#EXT-X-ENDLIST
`;
    const { calls, mapUrl } = makeMapper();
    const out = rewriteHlsPlaylist(playlist, 'https://origin.example/x/playlist.m3u8', mapUrl);

    expect(out).toContain('URI="skd://asset-1"');
    expect(out).toContain('URI="data:text/plain;base64,SG9sYQ=="');
    expect(out).toContain('#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z');
    expect(calls).toEqual([{ url: 'https://origin.example/x/segmento.ts', kind: 'segment' }]);
  });
});

describe('utilidades de seguridad del proxy', () => {
  it('el log de acceso nunca incluye query, tokens ni credenciales', () => {
    const line = formatAccessLog('GET', '/proxy', 206, 42);
    expect(line).toBe('GET /proxy 206 42ms');
    expect(line).not.toContain('token');
  });

  it('solo acepta URLs http(s) y limpia cabeceras', () => {
    expect(isHttpUrlString('http://example.com/a')).toBe(true);
    expect(isHttpUrlString('https://example.com/a')).toBe(true);
    expect(isHttpUrlString('file:///etc/passwd')).toBe(false);
    expect(isHttpUrlString('ftp://example.com/a')).toBe(false);
    expect(isHttpUrlString('no-es-url')).toBe(false);
    expect(sanitizeHeaderValue('Valor\r\nInyectado: x')).toBe('Valor  Inyectado: x');
    expect(sanitizeHeaderValue('   ')).toBeUndefined();
  });
});
