import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  M3uStreamParser,
  looksLikeNonPlaylist,
  parseExtinf,
  parseM3u,
  splitPipeOptions,
} from '../src/data/parsers/m3u';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

describe('parser M3U · atributos y título', () => {
  it('extrae tvg-id, tvg-name, tvg-logo, group-title y el título tras la coma', () => {
    const result = parseM3u(`#EXTM3U x-tvg-url="http://epg.example/guia.xml"
#EXTINF:-1 tvg-id="c1" tvg-name="Canal Uno" tvg-logo="http://img/1.png" group-title="General",Canal Uno HD
http://example.com/live/1.ts
`);

    expect(result.header.present).toBe(true);
    expect(result.header.attrs['x-tvg-url']).toBe('http://epg.example/guia.xml');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toEqual({
      name: 'Canal Uno HD',
      streamUrl: 'http://example.com/live/1.ts',
      tvgId: 'c1',
      tvgName: 'Canal Uno',
      tvgLogo: 'http://img/1.png',
      groupTitle: 'General',
      duration: '-1',
      httpUserAgent: '',
      httpReferrer: '',
    });
  });

  it('tolera atributos faltantes y usa tvg-name o "Sin título" como respaldo', () => {
    const { entries } = parseM3u(`#EXTM3U
#EXTINF:-1,Título solo
http://example.com/a.ts
#EXTINF:-1 tvg-name="Solo TVG",
http://example.com/b.ts
#EXTINF:-1 tvg-logo="http://img/logo.png",   
http://example.com/c.ts
#EXTINF:-1,   
http://example.com/d.ts
`);

    expect(entries.map((entry) => entry.name)).toEqual(['Título solo', 'Solo TVG', 'Sin título', 'Sin título']);
    expect(entries.every((entry) => entry.groupTitle === 'Sin grupo')).toBe(true);
    expect(entries[0]?.tvgId).toBe('');
    expect(entries[0]?.tvgLogo).toBe('');
    expect(entries[2]?.tvgLogo).toBe('http://img/logo.png');
  });

  it('soporta comillas dobles, simples, escapes y comas dentro de atributos', () => {
    const { entries } = parseM3u(`#EXTM3U
#EXTINF:-1 tvg-id='single-1' tvg-name='Canal, con coma' group-title="Películas, Acción",Título, con comas y "comillas"
http://example.com/x.ts
#EXTINF:-1 tvg-id="esc\\"ape" tvg-logo='http://img/a,b.png' group-title='Series HD',Mi Serie S01E02
http://example.com/y.ts
`);

    expect(entries[0]).toMatchObject({
      tvgId: 'single-1',
      tvgName: 'Canal, con coma',
      groupTitle: 'Películas, Acción',
      name: 'Título, con comas y "comillas"',
    });
    expect(entries[1]).toMatchObject({
      tvgId: 'esc"ape',
      tvgLogo: 'http://img/a,b.png',
      groupTitle: 'Series HD',
      name: 'Mi Serie S01E02',
    });
  });

  it('acepta atributos sin comillas y duraciones 0 o negativas', () => {
    const { entries } = parseM3u(`#EXTM3U
#EXTINF:0 tvg-id=abc123 group-title=Deportes,Partido en directo
http://example.com/live.ts
#EXTINF:-1.5 tvg-name=Respaldo,Otro canal
http://example.com/otro.ts
`);

    expect(entries[0]).toMatchObject({
      duration: '0',
      tvgId: 'abc123',
      groupTitle: 'Deportes',
      name: 'Partido en directo',
    });
    expect(entries[1]).toMatchObject({ duration: '-1.5', tvgName: 'Respaldo', name: 'Otro canal' });
  });

  it('tolera líneas mal formadas sin lanzar excepciones', () => {
    const { entries, stats } = parseM3u(`#EXTM3U
#EXTINF:-1 tvg-id="sin cerrar,comilla rota
http://example.com/rara.ts
#EXTINF:-1
#EXTINF:-1 tvg-name="Rescatado" group-title="General",
http://example.com/ok.ts
`);

    expect(entries).toHaveLength(2);
    expect(entries[0]?.name).toBe('Sin título');
    expect(entries[1]).toMatchObject({ name: 'Rescatado', tvgName: 'Rescatado', groupTitle: 'General' });
    expect(stats.ignoredLines).toBeGreaterThanOrEqual(1);
  });
});

describe('parser M3U · URLs, directivas y flujo', () => {
  it('conserva URLs con parámetros, comas, puertos y caracteres especiales', () => {
    const { entries } = parseM3u(`#EXTM3U
#EXTINF:-1,Película (2020) ñandú
https://cdn.example.com:8443/movie/user/pass/123.mp4?token=abc&exp=999&sig=a%2Fb#frag
#EXTINF:-1,URL con coma
http://example.com/a,b.ts?x=1&y=2
`);

    expect(entries[0]?.streamUrl).toBe(
      'https://cdn.example.com:8443/movie/user/pass/123.mp4?token=abc&exp=999&sig=a%2Fb#frag',
    );
    expect(entries[0]?.name).toBe('Película (2020) ñandú');
    expect(entries[1]?.streamUrl).toBe('http://example.com/a,b.ts?x=1&y=2');
  });

  it('interpreta EXTGRP y #EXTVLCOPT, y da prioridad a group-title', () => {
    const { entries } = parseM3u(`#EXTM3U
#EXTINF:-1,Canal A
#EXTGRP:Noticias
#EXTVLCOPT:http-user-agent=Agente/2
#EXTVLCOPT:http-referrer=http://ref.example/x
http://example.com/a.ts
#EXTINF:-1 group-title="Deportes",Canal B
#EXTGRP:Ignorado
http://example.com/b.ts
`);

    expect(entries[0]).toMatchObject({
      name: 'Canal A',
      groupTitle: 'Noticias',
      httpUserAgent: 'Agente/2',
      httpReferrer: 'http://ref.example/x',
    });
    expect(entries[1]).toMatchObject({ name: 'Canal B', groupTitle: 'Deportes' });
  });

  it('separa opciones de pipe de Kodi de la URL del stream', () => {
    expect(splitPipeOptions('http://example.com/live.ts|User-Agent=MiApp/1.0&Referer=http://ref.example/')).toEqual({
      url: 'http://example.com/live.ts',
      httpUserAgent: 'MiApp/1.0',
      httpReferrer: 'http://ref.example/',
    });
    expect(splitPipeOptions('http://example.com/live.ts?token=a|b')).toEqual({
      url: 'http://example.com/live.ts?token=a|b',
      httpUserAgent: '',
      httpReferrer: '',
    });
  });

  it('acepta listas sin cabecera #EXTM3U si tienen entradas válidas', () => {
    const result = parseM3u(`#EXTINF:-1,Canal sin cabecera
http://example.com/x.ts
`);
    expect(result.header.present).toBe(false);
    expect(result.entries).toHaveLength(1);
    expect(result.stats.hasHeader).toBe(false);
  });

  it('ignora BOM, CRLF, líneas en blanco, comentarios y entradas sin URL', () => {
    const text =
      '\uFEFF#EXTM3U\r\n' +
      '\r\n' +
      '# comentario libre\r\n' +
      '#EXTINF:-1,Canal 1\r\n' +
      'http://example.com/1.ts\r\n' +
      '#EXTINF:-1,Canal sin URL\r\n' +
      '#EXTINF:-1,Canal 2\r\n' +
      'http://example.com/2.ts\r\n' +
      'http://example.com/huerfana.ts\r\n';

    const result = parseM3u(text);
    expect(result.entries.map((entry) => entry.name)).toEqual(['Canal 1', 'Canal 2']);
    expect(result.stats.ignoredLines).toBeGreaterThanOrEqual(2);
  });

  it('detecta respuestas que no son M3U', () => {
    const html = parseM3u('<!DOCTYPE html><html><body>Error 404</body></html>');
    expect(html.entries).toHaveLength(0);
    expect(looksLikeNonPlaylist(html.stats.entryCount === 0 ? '<!DOCTYPE html>' : '')).toBe(true);

    const json = parseM3u('{"error":"unauthorized"}');
    expect(json.entries).toHaveLength(0);
    expect(looksLikeNonPlaylist('{"error":"unauthorized"}')).toBe(true);
  });

  it('parsea el fixture realista completo', () => {
    const text = readFileSync(path.join(fixturesDir, 'realista.m3u'), 'utf8');
    const { entries, header } = parseM3u(text);

    expect(header.present).toBe(true);
    expect(header.attrs['url-tvg']).toBe('http://epg.example.invalid/alt.xml');
    expect(entries).toHaveLength(8);

    expect(entries[0]).toMatchObject({
      name: 'Canal Uno HD',
      tvgId: 'canal.uno',
      tvgLogo: 'http://img.example.invalid/uno.png',
      groupTitle: 'General',
    });
    expect(entries[1]).toMatchObject({
      name: 'Dos: La Película (2021)',
      tvgId: 'canal.dos',
      tvgName: 'Canal, Dos',
      groupTitle: 'Películas, Acción',
    });
    expect(entries[1]?.streamUrl).toContain('?token=abc123&exp=999999&sig=a%2Fb');
    expect(entries[2]).toMatchObject({ name: 'Mi Serie S01E02 El regreso', groupTitle: 'Series HD' });
    expect(entries[3]).toMatchObject({ name: 'Serie Sola', groupTitle: 'Series HD' });
    expect(entries[4]).toMatchObject({ name: 'Señal con ñandú y emoji 🎬', duration: '0' });
    expect(entries[5]).toMatchObject({
      tvgId: 'canal.seis',
      groupTitle: 'Deportes',
      httpUserAgent: 'ButacaTest/1.0',
      httpReferrer: 'http://ref.example.invalid/deportes',
    });
    expect(entries[6]).toMatchObject({
      name: 'Clásico (1984) 1080p',
      streamUrl: 'http://stream.example.invalid/movie/user/pass/2007.mkv',
      httpUserAgent: 'OtroAgente/2.0',
      httpReferrer: 'http://ref.example.invalid/cine',
    });
    expect(entries[7]).toMatchObject({ name: 'Sin grupo ni logo', groupTitle: 'Sin grupo' });
  });
});

describe('parser M3U · streaming por chunks', () => {
  it('produce el mismo resultado con cualquier tamaño de chunk (incluido CRLF partido)', () => {
    const text = readFileSync(path.join(fixturesDir, 'realista.m3u'), 'utf8').replace(/\n/g, '\r\n');
    const expected = parseM3u(text).entries;

    for (const chunkSize of [1, 2, 5, 13, 64, 257, 4096]) {
      const parser = new M3uStreamParser();
      const collected = [];
      for (let offset = 0; offset < text.length; offset += chunkSize) {
        collected.push(...parser.push(text.slice(offset, offset + chunkSize)));
      }
      collected.push(...parser.finish());
      expect(collected, `chunkSize=${chunkSize}`).toEqual(expected);
    }
  });

  it('parseExtinf directo funciona con casos límite', () => {
    expect(parseExtinf('-1 tvg-id="a" group-title="G",Título')).toEqual({
      duration: '-1',
      attrs: { 'tvg-id': 'a', 'group-title': 'G' },
      title: 'Título',
    });
    expect(parseExtinf(' tvg-id="a" ,Título con espacio antes de coma')).toEqual({
      duration: '-1',
      attrs: { 'tvg-id': 'a' },
      title: 'Título con espacio antes de coma',
    });
    expect(parseExtinf('0,')).toEqual({ duration: '0', attrs: {}, title: '' });
  });
});

describe('parser M3U · rendimiento con 100.000 entradas', () => {
  it('procesa 100.000 entradas en menos de 5 segundos y sin perder ninguna', () => {
    const total = 100_000;
    const parts: string[] = ['#EXTM3U\n'];
    for (let i = 0; i < total; i += 1) {
      const group = i % 3 === 0 ? 'Deportes' : i % 3 === 1 ? 'Películas' : 'Series';
      parts.push(
        `#EXTINF:-1 tvg-id="ch${i}" tvg-name="Canal ${i}" tvg-logo="http://img.example/${i}.png" group-title="${group}",Canal de prueba ${i}\n`,
        `http://stream.example/live/user/pass/${i}.ts?token=t${i}\n`,
      );
    }
    const text = parts.join('');

    const started = performance.now();
    const result = parseM3u(text);
    const elapsed = performance.now() - started;

    expect(result.entries).toHaveLength(total);
    expect(result.entries[0]).toMatchObject({ name: 'Canal de prueba 0', tvgId: 'ch0', groupTitle: 'Deportes' });
    expect(result.entries[total - 1]).toMatchObject({
      name: `Canal de prueba ${total - 1}`,
      tvgId: `ch${total - 1}`,
      streamUrl: `http://stream.example/live/user/pass/${total - 1}.ts?token=t${total - 1}`,
    });
    expect(elapsed).toBeLessThan(5000);
  }, 15000);
});
