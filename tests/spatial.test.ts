import { describe, expect, it } from 'vitest';
import {
  findSpatialTarget,
  type SpatialCandidate,
  type SpatialRect,
} from '../src/services/a11y/spatialFocus';

function rect(left: number, top: number, width: number, height: number): SpatialRect {
  return { left, top, right: left + width, bottom: top + height };
}

function candidate(name: string, left: number, top: number, width = 100, height = 40): SpatialCandidate<string> {
  return { rect: rect(left, top, width, height), data: name };
}

// Cuadrícula 3×3 de botones de 100×40 con separación de 10 px.
function grid(): SpatialCandidate<string>[] {
  const items: SpatialCandidate<string>[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      items.push({
        rect: rect(col * 110, row * 50, 100, 40),
        data: `r${row}c${col}`,
      });
    }
  }
  return items;
}

describe('navegación espacial con flechas', () => {
  it('se mueve entre celdas vecinas de una cuadrícula en las cuatro direcciones', () => {
    const items = grid();
    const origin = rect(110, 50, 100, 40); // r1c1

    expect(findSpatialTarget(origin, items, 'right')).toBe('r1c2');
    expect(findSpatialTarget(origin, items, 'left')).toBe('r1c0');
    expect(findSpatialTarget(origin, items, 'down')).toBe('r2c1');
    expect(findSpatialTarget(origin, items, 'up')).toBe('r0c1');
  });

  it('devuelve null cuando no hay candidatos en esa dirección', () => {
    const items = grid();
    expect(findSpatialTarget(rect(0, 0, 100, 40), items, 'up')).toBeNull();
    expect(findSpatialTarget(rect(0, 0, 100, 40), items, 'left')).toBeNull();
    expect(findSpatialTarget(rect(220, 100, 100, 40), items, 'right')).toBeNull();
    expect(findSpatialTarget(rect(220, 100, 100, 40), items, 'down')).toBeNull();
  });

  it('prefiere el vecino alineado en la misma fila/columna frente a uno diagonal', () => {
    const items: SpatialCandidate<string>[] = [
      candidate('mismo-row', 110, 0, 100, 40),
      candidate('diagonal-cerca', 112, 45, 100, 40),
      candidate('fila-siguiente', 0, 50, 100, 40),
    ];
    // Desde (0,0) hacia la derecha: el de la misma fila gana aunque el diagonal esté algo más cerca.
    expect(findSpatialTarget(rect(0, 0, 100, 40), items, 'right')).toBe('mismo-row');
  });

  it('si no hay nada alineado, elige el candidato más cercano en la dirección indicada', () => {
    const items: SpatialCandidate<string>[] = [
      candidate('cerca', 140, 90, 60, 30),
      candidate('lejos', 220, 120, 60, 30),
      candidate('detras', -80, 10, 60, 30),
    ];
    expect(findSpatialTarget(rect(0, 0, 100, 40), items, 'right')).toBe('cerca');
  });

  it('ignora elementos que solo se solapan parcialmente hacia atrás', () => {
    const items = grid();
    // Centro en (160, 70); un elemento cuyo centro queda a la izquierda nunca es candidato a la derecha.
    expect(findSpatialTarget(rect(110, 50, 100, 40), items, 'right')).toBe('r1c2');
  });

  it('permite saltar de una barra lateral vertical al contenido a la derecha', () => {
    const items: SpatialCandidate<string>[] = [
      candidate('nav-directo', 10, 100, 180, 40),
      candidate('nav-peliculas', 10, 150, 180, 40),
      candidate('nav-series', 10, 200, 180, 40),
      candidate('contenido-cabecera', 260, 80, 200, 44),
      candidate('contenido-categoria-1', 260, 150, 180, 36),
      candidate('contenido-categoria-2', 260, 200, 180, 36),
      candidate('contenido-categoria-3', 450, 150, 180, 36),
    ];
    // Desde «Películas» (centro y=170) el destino alineado es la categoría 1 (centro y=168).
    expect(findSpatialTarget(rect(10, 150, 180, 40), items, 'right')).toBe('contenido-categoria-1');
  });

  it('ignora botones superpuestos dentro de la propia tarjeta (corazón) al avanzar a la derecha', () => {
    const items: SpatialCandidate<string>[] = [
      candidate('tarjeta-1', 0, 0, 170, 240),
      candidate('corazon-tarjeta-1', 130, 8, 32, 32),
      candidate('tarjeta-2', 180, 0, 170, 240),
    ];
    expect(findSpatialTarget(rect(0, 0, 170, 240), items, 'right')).toBe('tarjeta-2');
  });

  it('no se mueve a candidatos situados en la misma posición', () => {
    const items: SpatialCandidate<string>[] = [candidate('mismo', 0, 0, 100, 40)];
    expect(findSpatialTarget(rect(0, 0, 100, 40), items, 'right')).toBeNull();
    expect(findSpatialTarget(rect(0, 0, 100, 40), [], 'down')).toBeNull();
  });
});
