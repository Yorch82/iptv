#!/usr/bin/env node
/**
 * Fuentes sintéticas SOLO para pruebas manuales de desarrollo.
 * No forma parte de la app ni se empaqueta en el frontend.
 *
 *   node scripts/mock-sources.mjs
 *
 * Sirve en http://127.0.0.1:8790:
 *   /lista.m3u          lista M3U pequeña (12 entradas)
 *   /lista-100k.m3u     lista grande si existe scripts/out/lista-100k.m3u
 *   /lista-rota.html    página HTML de error (para probar formato inválido)
 *   /player_api.php     API Xtream simulada (usuario: demo, contraseña: demo1234)
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PORT = Number(process.env.MOCK_PORT ?? 8790) || 8790;
const largeFile = path.resolve(process.cwd(), 'scripts/out/lista-100k.m3u');
const mediaDir = path.resolve(process.cwd(), 'scripts/out/media');
const MEDIA_TYPES = {
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.ts': 'video/mp2t',
  '.m3u8': 'application/vnd.apple.mpegurl; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

const mediaPlaylist = `#EXTM3U x-tvg-url="http://127.0.0.1:${PORT}/guia.xml"
# Lista sintética con medios locales generados por scripts/generate-demo-media.mjs
#EXTINF:-1 tvg-id="media.hls" tvg-logo="http://127.0.0.1:${PORT}/media/poster.jpg" group-title="Media | Directo",Canal HLS (demo)
http://127.0.0.1:${PORT}/media/hls/demo.m3u8
#EXTINF:-1 tvg-id="media.ts" group-title="Media | Directo",Canal MPEG-TS (demo)
http://127.0.0.1:${PORT}/media/demo.ts
#EXTINF:-1 tvg-id="media.hls2" group-title="Media | Directo",Canal HLS 2 (demo)
http://127.0.0.1:${PORT}/media/hls/demo.m3u8?senal=2
#EXTINF:-1 tvg-id="media.multi" group-title="Media | Directo",Canal HLS multi-audio (demo)
http://127.0.0.1:${PORT}/media/hls-multi/multi.m3u8
#EXTINF:-1 tvg-id="media.caido" group-title="Media | Directo",Canal caído (demo)
http://127.0.0.1:${PORT}/media/no-existe.ts
#EXTINF:-1 tvg-logo="http://127.0.0.1:${PORT}/media/poster.jpg" group-title="Media | Películas",Película MP4 (2024)
http://127.0.0.1:${PORT}/media/demo.mp4
#EXTINF:-1 tvg-logo="http://127.0.0.1:${PORT}/media/poster.jpg" group-title="Media | Películas",Película MKV (2024)
http://127.0.0.1:${PORT}/media/demo.mkv
#EXTINF:-1 group-title="Media | Películas",Película MPEG-TS (2024)
http://127.0.0.1:${PORT}/media/demo.ts
#EXTINF:-1 tvg-logo="http://127.0.0.1:${PORT}/media/poster.jpg" group-title="Media | Series",Serie Demo S01E01 Primer episodio
http://127.0.0.1:${PORT}/media/demo.mp4
#EXTINF:-1 group-title="Media | Series",Serie Demo S01E02 Segundo episodio
http://127.0.0.1:${PORT}/media/demo.mp4
`;

// Lista para probar URLs sin extensión (como muchas listas IPTV reales):
// el servidor responde con MPEG-TS, HLS o MP4 según el Content-Type, sin extensión en la URL.
const extensionlessPlaylist = `#EXTM3U
# Lista sintética con URLs sin extensión (MPEG-TS, HLS y MP4)
#EXTINF:-1 tvg-id="sin-ext.ts" group-title="Sin extensión",Canal TS sin extensión (demo)
http://127.0.0.1:${PORT}/media/stream/2401
#EXTINF:-1 tvg-id="sin-ext.hls" group-title="Sin extensión",Canal HLS sin extensión (demo)
http://127.0.0.1:${PORT}/media/hls/canal-sin-extension
#EXTINF:-1 tvg-id="sin-ext.mp4" group-title="Sin extensión | Películas",Película MP4 sin extensión (2024)
http://127.0.0.1:${PORT}/media/stream/2402
`;

const smallPlaylist = `#EXTM3U x-tvg-url="http://127.0.0.1:${PORT}/guia.xml"
# Lista sintética de pruebas (12 entradas, sin contenido real)
#EXTINF:-1 tvg-id="c1" tvg-name="Canal Uno" tvg-logo="http://img.example.invalid/no-existe-1.png" group-title="General",Canal Uno HD
http://stream.example.invalid/live/demo/demo/101.ts
#EXTINF:-1 tvg-id="c2" tvg-name="Canal Dos" group-title="General",Canal Dos
http://stream.example.invalid/live/demo/demo/102.ts
#EXTINF:-1 tvg-id="c3" tvg-name="Canal Tres" group-title="Deportes",Canal Tres Sport
http://stream.example.invalid/live/demo/demo/103.ts
#EXTINF:-1 tvg-id="c4" group-title="Noticias",Canal 24 Noticias
http://stream.example.invalid/live/demo/demo/104.ts
#EXTINF:-1 tvg-id="c5" tvg-name="Canal Cinco" group-title="Sin grupo ni logo",Canal Cinco
http://stream.example.invalid/live/demo/demo/105.ts
#EXTINF:-1 tvg-id="m1" tvg-logo="http://img.example.invalid/no-existe-m1.jpg" group-title="Películas | Ciencia ficción",Horizonte Rojo (2021)
http://stream.example.invalid/movie/demo/demo/201.mp4?token=sintetico
#EXTINF:-1 tvg-id="m2" group-title="Películas | Ciencia ficción",Estación Órbita (2019) 1080p
http://stream.example.invalid/movie/demo/demo/202.mkv
#EXTINF:-1 tvg-id="m3" group-title="Películas | Clásicos",El Último Tren (1984)
http://stream.example.invalid/movie/demo/demo/203.mp4
#EXTINF:-1 tvg-id="s1" group-title="Series | Drama",Mi Serie S01E01 El inicio
http://stream.example.invalid/series/demo/demo/301.mkv
#EXTINF:-1 tvg-id="s1" group-title="Series | Drama",Mi Serie S01E02 El regreso
http://stream.example.invalid/series/demo/demo/302.mkv
#EXTINF:-1 tvg-id="s2" group-title="Series | Comedia",Otra Serie 1x01 Piloto
http://stream.example.invalid/series/demo/demo/303.mp4
#EXTINF:-1 tvg-id="s2" group-title="Series | Comedia",Otra Serie 1x02 Segunda parte
http://stream.example.invalid/series/demo/demo/304.mp4
`;

// -----------------------------------------------------------------------------
// Guía XMLTV sintética (siempre relativa a la hora actual para que «ahora» exista)
// -----------------------------------------------------------------------------

const EPG_MEDIA_CHANNELS = [
  ['media.hls', 'Canal HLS (demo)'],
  ['media.ts', 'Canal MPEG-TS (demo)'],
  ['media.hls2', 'Canal HLS 2 (demo)'],
  ['media.multi', 'Canal HLS multi-audio (demo)'],
  ['media.caido', 'Canal caído (demo)'],
  ['c1', 'Canal Uno HD'],
  ['c2', 'Canal Dos'],
  ['c3', 'Canal Tres Sport'],
  ['c4', 'Canal 24 Noticias'],
  ['c5', 'Canal Cinco'],
];

const EPG_XTREAM_CHANNELS = [
  ['xt.1', 'Canal Xtream Uno'],
  ['xt.2', 'Canal Xtream Dos'],
];

const EPG_TITLES = [
  'Cine de prueba',
  'Documental sintético',
  'Serie de prueba',
  'Magacín de la mañana',
  'Deportes en directo',
  'Película de sobremesa',
  'Concierto demo',
  'Reportaje del día',
];

function xmltvDate(ms) {
  const d = new Date(ms);
  const p = (value) => String(value).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildXmltv(channels, { pastBlocks = 1, futureBlocks = 5, blockMs = 2 * 60 * 60 * 1000 } = {}) {
  const now = Date.now();
  const base = Math.floor(now / blockMs) * blockMs;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv generator-info-name="Butaca mock">'];
  for (const [id, name] of channels) {
    lines.push(`  <channel id="${escapeXml(id)}"><display-name lang="es">${escapeXml(name)}</display-name></channel>`);
  }
  channels.forEach(([id, name], channelIndex) => {
    for (let block = -pastBlocks; block <= futureBlocks; block += 1) {
      const start = base + block * blockMs;
      const stop = start + blockMs;
      const titleIndex = (block + pastBlocks + channelIndex) % EPG_TITLES.length;
      const title = EPG_TITLES[titleIndex];
      lines.push(
        `  <programme start="${xmltvDate(start)}" stop="${xmltvDate(stop)}" channel="${escapeXml(id)}">` +
          `<title lang="es">${escapeXml(title)}</title>` +
          `<desc lang="es">Programa sintético de prueba para ${escapeXml(name)}.</desc>` +
          `<category lang="es">Prueba</category>` +
          `</programme>`,
      );
    }
  });
  lines.push('</tv>');
  return lines.join('\n');
}

const xtreamCategories = {
  get_live_categories: [
    { category_id: '1', category_name: 'General' },
    { category_id: '2', category_name: 'Deportes' },
    { category_id: '3', category_name: 'Vacía' },
  ],
  get_vod_categories: [
    { category_id: '10', category_name: 'Películas' },
    { category_id: '11', category_name: 'Clásicos' },
  ],
  get_series_categories: [{ category_id: '20', category_name: 'Series' }],
};

const xtreamStreams = {
  get_live_streams: [
    { stream_id: 1001, name: 'Canal Xtream Uno', stream_icon: 'http://img.example.invalid/xt1.png', category_id: '1', epg_channel_id: 'xt.1' },
    { stream_id: 1002, name: 'Canal Xtream Dos', category_id: '1', epg_channel_id: 'xt.2' },
    { stream_id: 1003, name: 'Evento Xtream', stream_icon: 'http://img.example.invalid/xt3.png', category_id: '2' },
    { stream_id: 1004, name: 'Canal sin categoría', category_id: '99' },
  ],
  get_vod_streams: [
    { stream_id: 2001, name: 'Horizonte Rojo', stream_icon: 'http://img.example.invalid/xm1.jpg', category_id: '10', container_extension: 'mp4', rating: '7.8' },
    { stream_id: 2002, name: 'El Último Tren', stream_icon: 'http://img.example.invalid/xm2.jpg', category_id: '11', container_extension: 'mkv', rating: '8.4' },
  ],
  get_series: [
    { series_id: 3001, name: 'Mi Serie Xtream', cover: 'http://img.example.invalid/xs1.jpg', plot: 'Serie sintética de prueba.', genre: 'Drama', releaseDate: '2022-03-01', rating: '8.1', category_id: '20' },
    { series_id: 3002, name: 'Otra Serie Xtream', cover: '', plot: 'Otra serie sintética.', genre: 'Comedia', releaseDate: '2020-06-15', rating: '7.2', category_id: '20' },
  ],
};

// Contenido binario sintético para probar Range y la reescritura HLS del proxy.
const binaryBlob = Buffer.alloc(256 * 1024);
for (let i = 0; i < binaryBlob.length; i += 1) binaryBlob[i] = i % 251;

const hlsMediaPlaylist = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:1
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
segment-001.ts
#EXTINF:6.0,
segment-002.ts
#EXT-X-ENDLIST
`;

const hlsMasterPlaylist = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Español",URI="media/audio/es.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,AUDIO="audio"
media/playlist.m3u8?calidad=baja
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,AUDIO="audio"
media/playlist-720.m3u8
`;

const hlsAudioPlaylist = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
audio-001.aac
#EXT-X-ENDLIST
`;

function serveRange(req, res, buffer, contentType) {
  const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  if (!range) {
    res.writeHead(200, { 'Content-Length': buffer.length });
    res.end(buffer);
    return;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) {
    res.writeHead(416, { 'Content-Range': `bytes */${buffer.length}` });
    res.end();
    return;
  }
  const start = match[1] ? Number.parseInt(match[1], 10) : Math.max(0, buffer.length - Number.parseInt(match[2] ?? '0', 10));
  const end = match[1] && match[2] ? Math.min(buffer.length - 1, Number.parseInt(match[2], 10)) : buffer.length - 1;
  if (!Number.isFinite(start) || start < 0 || start > end || start >= buffer.length) {
    res.writeHead(416, { 'Content-Range': `bytes */${buffer.length}` });
    res.end();
    return;
  }
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
    'Content-Length': end - start + 1,
  });
  res.end(buffer.subarray(start, end + 1));
}

const xtreamSeriesInfo = {
  '3001': {
    seasons: [
      { season_number: 1, name: 'Temporada 1' },
      { season_number: 2, name: 'Temporada 2' },
    ],
    info: {
      name: 'Mi Serie Xtream',
      cover: 'http://img.example.invalid/xs1.jpg',
      plot: 'Serie sintética de prueba con dos temporadas.',
      cast: 'Reparto de prueba',
      director: 'Dirección de prueba',
      genre: 'Drama',
      releaseDate: '2022-03-01',
      rating: '8.1',
    },
    episodes: {
      '1': [
        { id: '5001', episode_num: 1, title: 'El inicio', container_extension: 'mkv', info: { duration: '45 min', plot: 'Primer episodio sintético de la temporada 1.' } },
        { id: '5002', episode_num: 2, title: 'La duda', container_extension: 'mkv', info: { duration: '42 min', plot: 'Segundo episodio sintético de la temporada 1.' } },
      ],
      '2': [
        { id: '5003', episode_num: 1, title: 'El regreso', container_extension: 'mp4', info: { duration: '48 min', plot: 'Primer episodio sintético de la temporada 2.' } },
        { id: '5004', episode_num: 2, title: 'Desenlace', container_extension: 'mp4', info: { duration: '50 min', plot: 'Segundo episodio sintético de la temporada 2.' } },
      ],
    },
  },
  '3002': {
    seasons: [{ season_number: 1, name: 'Temporada 1' }],
    info: { name: 'Otra Serie Xtream', plot: 'Otra serie sintética de prueba.' },
    episodes: {
      '1': [
        { id: 5101, episode_num: 1, title: 'Piloto', container_extension: 'mp4', info: { duration: '30 min', plot: '' } },
      ],
    },
  },
};

// Rutas con la forma de Xtream Codes para probar la reproducción real desde el mock.
const XTREAM_MEDIA_ROUTES = {
  '/live/demo/demo1234/1001.ts': { file: 'demo.ts', type: 'video/mp2t' },
  '/live/demo/demo1234/1002.ts': { file: 'demo.ts', type: 'video/mp2t' },
  '/live/demo/demo1234/1003.ts': { file: 'demo.ts', type: 'video/mp2t' },
  '/movie/demo/demo1234/2001.mp4': { file: 'demo.mp4', type: 'video/mp4' },
  '/movie/demo/demo1234/2002.mkv': { file: 'demo.mkv', type: 'video/x-matroska' },
  '/series/demo/demo1234/5003.mp4': { file: 'demo.mp4', type: 'video/mp4' },
  '/series/demo/demo1234/5004.mp4': { file: 'demo.mp4', type: 'video/mp4' },
  '/series/demo/demo1234/5001.mkv': { file: 'demo.mkv', type: 'video/x-matroska' },
  '/series/demo/demo1234/5002.mkv': { file: 'demo.mkv', type: 'video/x-matroska' },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);

  if (Object.prototype.hasOwnProperty.call(XTREAM_MEDIA_ROUTES, url.pathname)) {
    const route = XTREAM_MEDIA_ROUTES[url.pathname];
    const filePath = path.join(mediaDir, route.file);
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'media_not_found', hint: 'Ejecuta: node scripts/generate-demo-media.mjs' }));
      return;
    }
    serveRange(req, res, fs.readFileSync(filePath), route.type);
    return;
  }

  if (url.pathname === '/lista-media.m3u') {
    res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(mediaPlaylist);
    return;
  }

  if (url.pathname === '/lista-sin-extension.m3u') {
    res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(extensionlessPlaylist);
    return;
  }

  // Recursos sin extensión en la URL: el tipo real lo indica el Content-Type.
  if (url.pathname === '/media/stream/2401' || url.pathname === '/media/stream/2402') {
    const isTs = url.pathname.endsWith('/2401');
    const filePath = path.join(mediaDir, isTs ? 'demo.ts' : 'demo.mp4');
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'media_not_found', hint: 'Ejecuta: node scripts/generate-demo-media.mjs' }));
      return;
    }
    serveRange(req, res, fs.readFileSync(filePath), isTs ? 'video/mp2t' : 'video/mp4');
    return;
  }

  if (url.pathname === '/media/hls/canal-sin-extension') {
    const filePath = path.join(mediaDir, 'hls', 'demo.m3u8');
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'media_not_found', hint: 'Ejecuta: node scripts/generate-demo-media.mjs' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(fs.readFileSync(filePath));
    return;
  }

  if (url.pathname.startsWith('/media/')) {
    let relative;
    try {
      relative = decodeURIComponent(url.pathname.slice('/media/'.length));
    } catch {
      relative = '';
    }
    const filePath = path.resolve(mediaDir, relative);
    const type = MEDIA_TYPES[path.extname(filePath).toLowerCase()];
    if (
      !relative ||
      !filePath.startsWith(mediaDir + path.sep) ||
      !type ||
      !fs.existsSync(filePath) ||
      !fs.statSync(filePath).isFile()
    ) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'media_not_found', hint: 'Ejecuta: node scripts/generate-demo-media.mjs' }));
      return;
    }
    const data = fs.readFileSync(filePath);
    if (
      type.startsWith('image/') ||
      type.startsWith('text/') ||
      type.startsWith('application/vnd.apple.mpegurl')
    ) {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store' });
      res.end(data);
      return;
    }
    serveRange(req, res, data, type);
    return;
  }

  if (url.pathname === '/video.bin') {
    serveRange(req, res, binaryBlob, 'video/mp4');
    return;
  }

  if (url.pathname === '/hls/master.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8' });
    res.end(hlsMasterPlaylist);
    return;
  }

  if (url.pathname === '/hls/media/playlist.m3u8' || url.pathname === '/hls/media/playlist-720.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8' });
    res.end(hlsMediaPlaylist);
    return;
  }

  if (url.pathname === '/hls/media/audio/es.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8' });
    res.end(hlsAudioPlaylist);
    return;
  }

  if (url.pathname === '/hls/media/segment-001.ts' || url.pathname === '/hls/media/segment-002.ts') {
    serveRange(req, res, binaryBlob, 'video/mp2t');
    return;
  }

  if (url.pathname === '/hls/media/init.mp4') {
    serveRange(req, res, binaryBlob, 'video/mp4');
    return;
  }

  if (url.pathname === '/hls/media/audio/audio-001.aac') {
    serveRange(req, res, binaryBlob, 'audio/aac');
    return;
  }

  if (url.pathname === '/guia.xml') {
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(buildXmltv(EPG_MEDIA_CHANNELS));
    return;
  }

  if (url.pathname === '/xmltv.php') {
    const username = url.searchParams.get('username');
    const password = url.searchParams.get('password');
    if (username !== 'demo' || password !== 'demo1234') {
      res.writeHead(401, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end('<tv generator-info-name="Butaca mock"></tv>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(buildXmltv(EPG_XTREAM_CHANNELS));
    return;
  }

  if (url.pathname === '/lista.m3u') {
    res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(smallPlaylist);
    return;
  }

  if (url.pathname === '/lista-rota.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><body><h1>Esto no es una lista M3U</h1></body></html>');
    return;
  }

  if (url.pathname === '/lista-100k.m3u') {
    if (!fs.existsSync(largeFile)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Genera antes la lista con: npm run generate:m3u -- --count 100000');
      return;
    }
    const stats = fs.statSync(largeFile);
    res.writeHead(200, {
      'Content-Type': 'audio/x-mpegurl; charset=utf-8',
      'Content-Length': stats.size,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(largeFile).pipe(res);
    return;
  }

  if (url.pathname === '/player_api.php') {
    const username = url.searchParams.get('username');
    const password = url.searchParams.get('password');
    const action = url.searchParams.get('action') ?? '';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    if (username !== 'demo' || password !== 'demo1234') {
      res.end(JSON.stringify({ user_info: { auth: 0 } }));
      return;
    }
    if (!action) {
      res.end(JSON.stringify({ user_info: { auth: 1, username, status: 'Active' }, server_info: { url: '127.0.0.1', port: String(PORT) } }));
      return;
    }
    if (action === 'get_series_info') {
      const seriesId = url.searchParams.get('series_id') ?? '';
      res.end(JSON.stringify(xtreamSeriesInfo[seriesId] ?? {}));
      return;
    }
    const payload = xtreamCategories[action] ?? xtreamStreams[action];
    if (payload) {
      res.end(JSON.stringify(payload));
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify([]));
    return;
  }

  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      [
        'Fuentes sintéticas de prueba de Butaca',
        `Lista M3U:   http://127.0.0.1:${PORT}/lista.m3u`,
        `Lista 100k:  http://127.0.0.1:${PORT}/lista-100k.m3u (requiere npm run generate:m3u)`,
        `Lista media: http://127.0.0.1:${PORT}/lista-media.m3u (requiere node scripts/generate-demo-media.mjs)`,
        `Sin extensión: http://127.0.0.1:${PORT}/lista-sin-extension.m3u (MPEG-TS, HLS y MP4 sin extensión)`,
        `HTML roto:   http://127.0.0.1:${PORT}/lista-rota.html`,
        `Guía XMLTV:  http://127.0.0.1:${PORT}/guia.xml · Xtream: http://127.0.0.1:${PORT}/xmltv.php`,
        `Xtream:      servidor http://127.0.0.1:${PORT} · usuario demo · contraseña demo1234`,
        `HLS:         http://127.0.0.1:${PORT}/hls/master.m3u8`,
        `Range:       http://127.0.0.1:${PORT}/video.bin`,
        '',
      ].join('\n'),
    );
    return;
  }

  // Cualquier otra ruta devuelve 404 (para probar errores HTTP reales a través del proxy).
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'not_found' }));
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') console.error(`El puerto ${PORT} ya está en uso. Define MOCK_PORT.`);
  else console.error('No se pudo iniciar el servidor de pruebas.');
  process.exitCode = 1;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Fuentes sintéticas de prueba en http://127.0.0.1:${PORT}`);
  console.log(`  M3U:    http://127.0.0.1:${PORT}/lista.m3u`);
  console.log(`  Xtream: http://127.0.0.1:${PORT} · usuario demo · contraseña demo1234`);
});
