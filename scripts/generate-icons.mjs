#!/usr/bin/env node
/**
 * Genera los iconos PNG de la PWA a partir del mismo dibujo que `public/favicon.svg`
 * (fondo redondeado oscuro + círculo ámbar + letra B), sin dependencias externas.
 *
 *   node scripts/generate-icons.mjs
 *
 * Salida en public/icons:
 *   icon-192.png · icon-512.png · icon-maskable-512.png · apple-touch-icon.png
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve(process.cwd(), 'public/icons');
const SS = 4; // supermuestreo 4×4 por píxel

const COLORS = {
  bg: [0x19, 0x1d, 0x24],
  amber: [0xf2, 0xb6, 0x4a],
  ink: [0x14, 0x18, 0x1d],
};

// Ruta de la letra B (misma que favicon.svg, viewBox 64×64).
const B_PATH =
  'M24.5 19.5h11.2c4.7 0 8 2.5 8 6.5 0 2.5-1.3 4.3-3.4 5.2 3 .8 4.9 2.9 4.9 5.9 0 4.4-3.5 7.2-8.7 7.2H24.5V19.5Zm5.7 5v5.9h4.8c1.9 0 3-1 3-2.9 0-1.9-1.1-3-3-3h-4.8Zm0 10.6v6.1h5.3c2.2 0 3.5-1.1 3.5-3 0-2-1.3-3.1-3.5-3.1h-5.3Z';

// -----------------------------------------------------------------------------
// Aplanado de la ruta SVG (M/m, H/h, V/v, C/c, Z/z) a polígonos
// -----------------------------------------------------------------------------

function flattenPath(d, cubicSteps = 18) {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const polygons = [];
  let polygon = null;
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';

  const num = () => Number(tokens[i++]);
  const ensurePolygon = () => {
    if (!polygon) {
      polygon = [[cx, cy]];
      polygons.push(polygon);
    }
  };
  const push = (x, y) => {
    ensurePolygon();
    polygon.push([x, y]);
    cx = x;
    cy = y;
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (/^[a-zA-Z]$/.test(token)) {
      cmd = token;
      i += 1;
    }
    switch (cmd) {
      case 'M': {
        const x = num();
        const y = num();
        cx = x;
        cy = y;
        sx = x;
        sy = y;
        polygon = [[x, y]];
        polygons.push(polygon);
        cmd = 'L';
        break;
      }
      case 'm': {
        const x = cx + num();
        const y = cy + num();
        cx = x;
        cy = y;
        sx = x;
        sy = y;
        polygon = [[x, y]];
        polygons.push(polygon);
        cmd = 'l';
        break;
      }
      case 'L': {
        push(num(), num());
        break;
      }
      case 'l': {
        push(cx + num(), cy + num());
        break;
      }
      case 'H': {
        push(num(), cy);
        break;
      }
      case 'h': {
        push(cx + num(), cy);
        break;
      }
      case 'V': {
        push(cx, num());
        break;
      }
      case 'v': {
        push(cx, cy + num());
        break;
      }
      case 'C':
      case 'c': {
        const rel = cmd === 'c';
        const x1 = rel ? cx + num() : num();
        const y1 = rel ? cy + num() : num();
        const x2 = rel ? cx + num() : num();
        const y2 = rel ? cy + num() : num();
        const x = rel ? cx + num() : num();
        const y = rel ? cy + num() : num();
        const x0 = cx;
        const y0 = cy;
        ensurePolygon();
        for (let s = 1; s <= cubicSteps; s += 1) {
          const t = s / cubicSteps;
          const mt = 1 - t;
          const px =
            mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x;
          const py =
            mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y;
          polygon.push([px, py]);
        }
        cx = x;
        cy = y;
        break;
      }
      case 'Z':
      case 'z': {
        polygon = null;
        cx = sx;
        cy = sy;
        // Tras cerrar, un nuevo comando de dibujo sin M empieza subruta en el punto inicial.
        cmd = 'M';
        break;
      }
      default:
        // Comando no soportado en esta ruta: evita bucle infinito.
        i += 1;
        break;
    }
  }
  return polygons;
}

const B_POLYGONS = flattenPath(B_PATH);

function pointInPolygons(polygons, x, y) {
  let inside = false;
  for (const poly of polygons) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
  }
  return inside;
}

// -----------------------------------------------------------------------------
// Composición de píxeles
// -----------------------------------------------------------------------------

function insideRoundedRect(px, py, size, radius) {
  const min = Math.min(px, size - px);
  const minY = Math.min(py, size - py);
  if (min < 0 || minY < 0) return false;
  if (min >= radius || minY >= radius) return true;
  const dx = radius - min;
  const dy = radius - minY;
  return dx * dx + dy * dy <= radius * radius;
}

/**
 * @param {number} size
 * @param {{ rounded: boolean, logoScale: number }} options
 */
function renderIcon(size, { rounded, logoScale }) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = (16 / 64) * size;
  const inv = 64 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          const inBg = !rounded || insideRoundedRect(px, py, size, radius);
          if (!inBg) continue;
          let color = COLORS.bg;
          // Coordenadas en el viewBox 64×64 del logo, escaladas alrededor del centro.
          const vx = 32 + (px * inv - 32) / logoScale;
          const vy = 32 + (py * inv - 32) / logoScale;
          const dx = vx - 32;
          const dy = vy - 31;
          if (dx * dx + dy * dy <= 18 * 18) {
            color = COLORS.amber;
            if (pointInPolygons(B_POLYGONS, vx, vy)) color = COLORS.ink;
          }
          r += color[0];
          g += color[1];
          b += color[2];
          a += 255;
        }
      }
      const samples = SS * SS;
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r / samples);
      rgba[offset + 1] = Math.round(g / samples);
      rgba[offset + 2] = Math.round(b / samples);
      rgba[offset + 3] = Math.round(a / samples);
    }
  }
  return rgba;
}

// -----------------------------------------------------------------------------
// Codificador PNG (RGBA de 8 bits, sin filtro)
// -----------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profundidad
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// -----------------------------------------------------------------------------
// Salida
// -----------------------------------------------------------------------------

const OUTPUTS = [
  { file: 'icon-192.png', size: 192, rounded: true, logoScale: 1 },
  { file: 'icon-512.png', size: 512, rounded: true, logoScale: 1 },
  { file: 'icon-maskable-512.png', size: 512, rounded: false, logoScale: 0.8 },
  { file: 'apple-touch-icon.png', size: 180, rounded: false, logoScale: 0.86 },
];

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const output of OUTPUTS) {
  const pixels = renderIcon(output.size, { rounded: output.rounded, logoScale: output.logoScale });
  const png = encodePng(output.size, output.size, pixels);
  const target = path.join(OUT_DIR, output.file);
  fs.writeFileSync(target, png);
  console.log(`${output.file} · ${output.size}×${output.size} · ${(png.length / 1024).toFixed(1)} KB`);
}
