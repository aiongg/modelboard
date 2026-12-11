import type { Point } from '@modelboard/shared';

/**
 * Returns `preferred`, or the first spot down and to the right of it (in `step` increments)
 * that no existing item occupies exactly, so repeated creates at one spot fan out visibly.
 */
export const findFreeSpot = (
  preferred: Point,
  occupied: Iterable<Point>,
  step: number,
  maxTries = 50,
): Point => {
  const taken = new Set<string>();
  for (const p of occupied) taken.add(`${Math.round(p.x)},${Math.round(p.y)}`);
  for (let i = 0; i < maxTries; i++) {
    const candidate = { x: preferred.x + i * step, y: preferred.y + i * step };
    if (!taken.has(`${Math.round(candidate.x)},${Math.round(candidate.y)}`)) return candidate;
  }
  return preferred;
};
