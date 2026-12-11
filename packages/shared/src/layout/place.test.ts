import { describe, expect, it } from 'vitest';
import type { Rect } from '../geometry.ts';
import { GRID_SIZE as G, rectsOverlap } from './grid.ts';
import { centredRect, placeInRowRightOf, placeNear } from './place.ts';

describe('centredRect', () => {
  it('centres on the point, snapped to the grid', () => {
    expect(centredRect({ x: 250, y: 310 }, { width: 480, height: 600 })).toEqual({
      x: 0,
      y: 0,
      width: 480,
      height: 600,
    });
  });
});

describe('placeInRowRightOf', () => {
  it('places each window one cell right of the last, past obstacles', () => {
    const anchor = { x: 0, y: 0, width: 240, height: 240 };
    const obstacle = { x: 264, y: 48, width: 96, height: 96 };
    const rects = placeInRowRightOf(anchor, [anchor, anchor], [anchor, obstacle]);
    expect(rects).toEqual([
      { x: 384, y: 0, width: 240, height: 240 },
      { x: 648, y: 0, width: 240, height: 240 },
    ]);
  });
});

describe('placeNear', () => {
  const size = { width: 192, height: 192 };

  it('centres on the point when the spot is free', () => {
    expect(placeNear({ x: 96, y: 96 }, size, [])).toEqual({ x: 0, y: 0, ...size });
  });

  it('takes the nearest spot that keeps a cell clear of every window', () => {
    const blocker = { x: -48, y: -48, width: 480, height: 240 };
    const placed = placeNear({ x: 96, y: 96 }, size, [blocker]);
    expect(placed).toEqual({ x: 0, y: 216, ...size });
  });

  it('never covers a window, however crowded the view', () => {
    const obstacles: Rect[] = [];
    for (let i = 0; i < 12; i++) {
      const rect = placeNear({ x: 0, y: 0 }, size, obstacles);
      for (const o of obstacles) expect(rectsOverlap(rect, o)).toBe(false);
      expect(Number.isInteger(rect.x / G) && Number.isInteger(rect.y / G)).toBe(true);
      obstacles.push(rect);
    }
  });
});
