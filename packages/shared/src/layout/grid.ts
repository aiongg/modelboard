import type { Rect } from '../geometry.ts';

/** World units between grid dots; windows move and resize in these steps and sit this far apart. */
export const GRID_SIZE = 24;

/** The nearest grid line. `|| 0` turns -0 into 0 so snapped values compare and serialise cleanly. */
export const snapValue = (value: number, grid: number = GRID_SIZE): number =>
  Math.round(value / grid) * grid || 0;

/** The first grid line at or after `value`. */
export const snapUp = (value: number, grid: number = GRID_SIZE): number =>
  Math.ceil(value / grid) * grid || 0;

/** The last grid line at or before `value`. */
export const snapDown = (value: number, grid: number = GRID_SIZE): number =>
  Math.floor(value / grid) * grid || 0;

/** Rounds position and size to the nearest grid line; sizes never drop below one cell. */
export const snapToGrid = (rect: Rect, grid: number = GRID_SIZE): Rect => ({
  x: snapValue(rect.x, grid),
  y: snapValue(rect.y, grid),
  width: Math.max(grid, snapValue(rect.width, grid)),
  height: Math.max(grid, snapValue(rect.height, grid)),
});

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The smallest rectangle holding every rect; null when there are none. */
export const boundsOf = (rects: Iterable<Rect>): Rect | null => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};
