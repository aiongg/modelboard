import { GRID_SIZE, rectsOverlap, snapToGrid } from '@modelboard/shared';
import type { Rect, Size } from '@modelboard/shared';

/** Where windows go on a board that has no window of their anchor: right of the origin. */
export const ORIGIN_ANCHOR: Rect = { x: -GRID_SIZE, y: 0, width: 0, height: 0 };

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
