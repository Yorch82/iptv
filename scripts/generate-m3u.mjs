#!/usr/bin/env node
/**
 * Genera una lista M3U sintética para pruebas manuales de rendimiento.
 * No contiene canales ni contenido real: las URLs apuntan a example.invalid.
 *
 * Uso:
 *   npm run generate:m3u -- --count 100000
 *   npm run generate:m3u -- --count 500 --out scripts/out/lista-500.m3u
 */
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = { count: 100000, out: 'scripts/out/lista-100k.m3u' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--count' && argv[i + 1]) {
      args.count = Number.parseInt(argv[i + 1], 10);
      i += 1;
    } else if (argv[i] === '--out' && argv[i + 1]) {
      args.out = argv[i + 1];
      i += 1;
    }
  }
  if (!Number.isFinite(args.count) || args.count < 1) {
    throw new Error('--count debe ser un entero positivo');
  }
  return args;
}

const { count, out } = parseArgs(process.argv.slice(2));
const outPath = path.resolve(process.cwd(), out);
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const stream = fs.createWriteStream(outPath, { encoding: 'utf8' });
stream.write(`#EXTM3U x-tvg-url="http://epg.example.invalid/guia.xml"\n`);
stream.write(`# Lista sintética de ${count} entradas para pruebas de carga (sin contenido real)\n`);

const pad = (value, size) => String(value).padStart(size, '0');
const write = (line) =>
  new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    const onDone = () => {
      stream.off('error', onError);
      resolve();
    };
    stream.once('error', onError);
    if (stream.write(line)) onDone();
    else stream.once('drain', onDone);
  });

const BATCH = 2000;
for (let start = 0; start < count; start += BATCH) {
  let block = '';
  const end = Math.min(count, start + BATCH);
  for (let i = start; i < end; i += 1) {
    const id = pad(i, 6);
    const kind = i % 10;
    if (kind < 5) {
      // Canales en directo
      block += `#EXTINF:-1 tvg-id="ch${id}" tvg-name="Canal ${id}"${i % 3 === 0 ? '' : ` tvg-logo="http://img.example.invalid/canal-${id}.png"`} group-title="Directo | Prueba",Canal de prueba ${id} HD\n`;
      block += `http://stream.example.invalid/live/demo/demo/${100000 + i}.ts\n`;
    } else if (kind < 8) {
      // Películas
      block += `#EXTINF:-1 tvg-id="mv${id}" tvg-logo="http://img.example.invalid/pelicula-${id}.jpg" group-title="Películas | Prueba",Película de prueba ${id} (${1990 + (i % 35)})\n`;
      block += `http://stream.example.invalid/movie/demo/demo/${200000 + i}.mp4?token=sintetico${id}\n`;
    } else {
      // Series: 2 episodios por serie sintética
      const seriesNumber = Math.floor(i / 20);
      const season = 1 + (Math.floor(i / 10) % 2);
      const episode = 1 + (i % 10);
      block += `#EXTINF:-1 tvg-id="sr${id}" tvg-logo="http://img.example.invalid/serie-${pad(seriesNumber, 4)}.jpg" group-title="Series | Prueba",Serie de prueba ${pad(seriesNumber, 4)} S${pad(season, 2)}E${pad(episode, 2)} Episodio ${episode}\n`;
      block += `http://stream.example.invalid/series/demo/demo/${300000 + i}.mkv\n`;
    }
  }
  // eslint-disable-next-line no-await-in-loop
  await write(block);
}

stream.end();
await new Promise((resolve, reject) => {
  stream.once('finish', resolve);
  stream.once('error', reject);
});

const stats = fs.statSync(outPath);
console.log(`Lista sintética generada: ${count.toLocaleString('es-ES')} entradas · ${(stats.size / (1024 * 1024)).toFixed(1)} MB`);
console.log(`Archivo: ${outPath}`);
