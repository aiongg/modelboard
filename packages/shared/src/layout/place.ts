import type { Point, Rect, Size } from '../geometry.ts';
import { GRID_SIZE, rectsOverlap, snapDown, snapToGrid, snapUp } from './grid.ts';

/** Where windows go on a board that has no window of their anchor: right of the origin. */
export const ORIGIN_ANCHOR: Rect = { x: -GRID_SIZE, y: 0, width: 0, height: 0 };

/** A rect of `size` centred on `centre`, snapped to the grid. */
export const centredRect = (centre: Point, size: Size, grid: number = GRID_SIZE): Rect =>
  snapToGrid({ x: centre.x - size.width / 2, y: centre.y - size.height / 2, ...size }, grid);

/**
 * Lays windows out in a row starting one grid cell right of `anchor`, top-aligned with it,
 * snapped to the grid. A window that would overlap an obstacle or an earlier window moves
 * right past it.
 */
export const placeInRowRightOf = (
  anchor: Rect,
  sizes: readonly Size[],
  obstacles: readonly Rect[],
): Rect[] => {
  const placed: Rect[] = [];
  let x = anchor.x + anchor.width + GRID_SIZE;
  for (const size of sizes) {
    let rect = snapToGrid({ x, y: anchor.y, ...size });
    for (;;) {
      const hit = [...obstacles, ...placed].find((other) => rectsOverlap(rect, other));
      if (!hit) break;
      // Snapping moves at most half a cell, less than the one-cell gap, so x always advances.
      rect = snapToGrid({ ...rect, x: hit.x + hit.width + GRID_SIZE });
    }
    placed.push(rect);
    x = rect.x + rect.width + GRID_SIZE;
  }
  return placed;
};

/** Where one window of `size` goes beside `anchor`; see `placeInRowRightOf`. */
export const placeRightOf = (anchor: Rect, size: Size, obstacles: readonly Rect[]): Rect =>
  placeInRowRightOf(anchor, [size], obstacles)[0] ?? snapToGrid({ ...anchor, ...size });

/**
 * The free spot nearest `centre` for a window of `size`: centred on it when nothing is in the
 * way, otherwise the closest grid position that keeps one cell clear of every obstacle.
 */
export const placeNear = (centre: Point, size: Size, obstacles: readonly Rect[]): Rect => {
  const gap = GRID_SIZE;
  const preferred = centredRect(centre, size);
  const { width, height } = preferred;
  const clear = (x: number, y: number): boolean =>
    obstacles.every(
      (o) =>
        x >= o.x + o.width + gap ||
        o.x >= x + width + gap ||
        y >= o.y + o.height + gap ||
        o.y >= y + height + gap,
    );
  if (clear(preferred.x, preferred.y)) return preferred;
  // The nearest free spot touches some obstacle's one-cell margin, and on the other axis sits
  // at the preferred coordinate or against another margin, so these lines contain it.
  const xs = new Set([preferred.x]);
  const ys = new Set([preferred.y]);
  for (const o of obstacles) {
    xs.add(snapUp(o.x + o.width + gap)).add(snapDown(o.x - gap - width));
    ys.add(snapUp(o.y + o.height + gap)).add(snapDown(o.y - gap - height));
  }
  let best: Rect = preferred;
  let bestDistance = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const distance = (x - preferred.x) ** 2 + (y - preferred.y) ** 2;
      const better =
        distance < bestDistance ||
        (distance === bestDistance && (y < best.y || (y === best.y && x < best.x)));
      if (better && clear(x, y)) {
        best = { x, y, width, height };
        bestDistance = distance;
      }
    }
  }
  return best;
};
