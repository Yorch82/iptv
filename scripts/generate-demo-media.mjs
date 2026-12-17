#!/usr/bin/env node
/**
 * Genera medios sintéticos de prueba (vídeo de barras + tono) para validar el reproductor
 * contra el mock local. Requiere FFmpeg en el PATH. Salida en scripts/out/media (ignorada por git).
 *
 *   node scripts/generate-demo-media.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve(process.cwd(), 'scripts/out/media');
const hlsDir = path.join(outDir, 'hls');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(hlsDir, { recursive: true });

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

const input = [
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=12',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
];

const mp4 = path.join(outDir, 'demo.mp4');
ffmpeg([
  ...input,
  '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-profile:v', 'main',
  '-g', '50', '-keyint_min', '50', '-sc_threshold', '0',
  '-c:a', 'aac', '-b:a', '96k', '-shortest',
  '-movflags', '+faststart',
  mp4,
]);

// MKV (mismos códecs que el MP4) para comprobar el comportamiento nativo del navegador.
ffmpeg(['-i', mp4, '-c', 'copy', path.join(outDir, 'demo.mkv')]);

// MPEG-TS en un solo archivo (directo/VOD de prueba).
ffmpeg(['-i', mp4, '-c', 'copy', '-f', 'mpegts', path.join(outDir, 'demo.ts')]);

// HLS con segmentos MPEG-TS de 4 s.
ffmpeg([
  '-i', mp4,
  '-c', 'copy',
  '-f', 'hls',
  '-hls_time', '4',
  '-hls_list_size', '0',
  '-hls_playlist_type', 'vod',
  '-hls_segment_filename', path.join(hlsDir, 'demo-%03d.ts'),
  path.join(hlsDir, 'demo.m3u8'),
]);

// HLS con dos pistas de audio (español 440 Hz / inglés 880 Hz) y subtítulos WebVTT.
const multiDir = path.join(outDir, 'hls-multi');
fs.mkdirSync(multiDir, { recursive: true });
ffmpeg([
  '-i', mp4,
  '-f', 'lavfi', '-i', 'sine=frequency=880:duration=12',
  '-map', '0:v:0', '-map', '0:a:0', '-map', '1:a:0',
  '-c:v', 'copy', '-c:a', 'aac', '-b:a', '64k', '-ac', '2', '-ar', '48000',
  '-master_pl_name', 'multi.m3u8',
  '-var_stream_map',
  'v:0,agroup:aud,name:video a:0,agroup:aud,name:spa,language:spa,default:yes a:1,agroup:aud,name:eng,language:eng',
  '-f', 'hls', '-hls_time', '4', '-hls_list_size', '0', '-hls_playlist_type', 'vod',
  '-hls_segment_filename', path.join(multiDir, '%v-%03d.ts'),
  path.join(multiDir, '%v.m3u8'),
]);
fs.writeFileSync(
  path.join(multiDir, 'subs-es.m3u8'),
  ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:12', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXTINF:12.0,', 'subs-es.vtt', '#EXT-X-ENDLIST', ''].join('\n'),
);
fs.writeFileSync(
  path.join(multiDir, 'subs-es.vtt'),
  [
    'WEBVTT',
    '',
    '00:00:00.500 --> 00:00:03.500',
    '[Subtítulo de prueba en español]',
    '',
    '00:00:04.000 --> 00:00:08.000',
    'Segunda línea de subtítulos',
    '',
    '00:00:08.500 --> 00:00:11.500',
    'Fin del subtítulo de prueba',
    '',
  ].join('\n'),
);
fs.writeFileSync(
  path.join(multiDir, 'multi.m3u8'),
  [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="Español",DEFAULT=YES,LANGUAGE="spa",CHANNELS="2",URI="spa.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="English",DEFAULT=NO,LANGUAGE="eng",CHANNELS="2",URI="eng.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Español",LANGUAGE="es",DEFAULT=NO,AUTOSELECT=NO,FORCED=NO,URI="subs-es.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=765536,AVERAGE-BANDWIDTH=757514,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="group_aud",SUBTITLES="subs"',
    'video.m3u8',
    '',
  ].join('\n'),
);

// Póster sintético para probar la carga de imágenes reales.
ffmpeg([
  '-f', 'lavfi', '-i', 'testsrc2=size=600x900:rate=1:duration=1',
  '-frames:v', '1',
  path.join(outDir, 'poster.jpg'),
]);

console.log(`Medios sintéticos generados en ${outDir}`);
console.log('  demo.mp4 · demo.mkv · demo.ts · demo.m3u8 (+ segmentos) · hls-multi/ (2 audios + subtítulos) · poster.jpg');
