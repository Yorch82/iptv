/** Navegación espacial con flechas (mando a distancia / TV). Lógica pura y testeable. */

export type SpatialDirection = 'up' | 'down' | 'left' | 'right';

export interface SpatialRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SpatialCandidate<T> {
  rect: SpatialRect;
  data: T;
}

function center(rect: SpatialRect): { x: number; y: number } {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
}

/**
 * Elige el mejor candidato en la dirección indicada:
 * - Solo elementos cuyo centro queda estrictamente en esa dirección.
 * - Se prefieren candidatos alineados (su intervalo perpendicular solapa con el del origen).
 * - La distancia perpendicular penaliza más que la principal para no saltar entre filas/columnas.
 */
export function findSpatialTarget<T>(
  origin: SpatialRect,
  candidates: Array<SpatialCandidate<T>>,
  direction: SpatialDirection,
): T | null {
  const oc = center(origin);
  const horizontal = direction === 'left' || direction === 'right';
  const positive = direction === 'right' || direction === 'down';
  const sign = positive ? 1 : -1;

  const originPerpStart = horizontal ? origin.top : origin.left;
  const originPerpEnd = horizontal ? origin.bottom : origin.right;
  const originPrimarySize = horizontal ? origin.right - origin.left : origin.bottom - origin.top;
  const originFarEdge = horizontal
    ? positive
      ? origin.right
      : origin.left
    : positive
      ? origin.bottom
      : origin.top;
  // Tolerancia para elementos ligeramente solapados; evita que un botón superpuesto
  // dentro de una tarjeta (p. ej. el corazón) robe la flecha hacia el siguiente elemento.
  const edgeTolerance = Math.min(12, Math.max(0, originPrimarySize) * 0.2);

  interface Scored {
    data: T;
    score: number;
    primary: number;
    aligned: boolean;
  }
  const scored: Scored[] = [];

  for (const candidate of candidates) {
    const rect = candidate.rect;
    // El borde cercano del candidato debe quedar más allá del borde opuesto del origen.
    const nearEdge = horizontal
      ? positive
        ? rect.left
        : rect.right
      : positive
        ? rect.top
        : rect.bottom;
    if (positive ? nearEdge < originFarEdge - edgeTolerance : nearEdge > originFarEdge + edgeTolerance) {
      continue;
    }
    const c = center(rect);
    const deltaPrimary = ((horizontal ? c.x - oc.x : c.y - oc.y)) * sign;
    if (deltaPrimary <= 1) continue;

    const deltaPerp = Math.abs(horizontal ? c.y - oc.y : c.x - oc.x);
    const candPerpStart = horizontal ? rect.top : rect.left;
    const candPerpEnd = horizontal ? rect.bottom : rect.right;
    const overlap = Math.min(originPerpEnd, candPerpEnd) - Math.max(originPerpStart, candPerpStart);
    const aligned = overlap > 0;

    scored.push({
      data: candidate.data,
      aligned,
      primary: deltaPrimary,
      score: aligned ? deltaPrimary + deltaPerp * 0.6 : deltaPrimary + deltaPerp * 2.6,
    });
  }

  if (scored.length === 0) return null;
  const aligned = scored.filter((item) => item.aligned);
  const pool = aligned.length > 0 ? aligned : scored;
  pool.sort((a, b) => a.score - b.score || a.primary - b.primary);
  return pool[0]!.data;
}
