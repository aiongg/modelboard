import { describe, expect, it } from 'vitest';
import type { Rect, Size } from '../geometry.ts';
import { GRID_SIZE as G, snapToGrid, snapValue } from './grid.ts';
import { NEIGHBOUR_RANGE, snapToNeighbours, WINDOW_SIDES, type WindowSide } from './snap.ts';
import { tidyLayout } from './tidy.ts';

const MIN: Size = { width: 96, height: 96 };
/** Snap distance in world units at zoom 0.5. */
const D = 24;
const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

const move = (raw: Rect, neighbours: Rect[], distance = D) =>
  snapToNeighbours({
    raw,
    onGrid: snapToGrid(raw),
    sides: WINDOW_SIDES,
    minSize: MIN,
    neighbours,
    distance,
  });

/** Like `snapResizedRect` in the web app for a right or bottom edge: the opposite edges stay. */
const resize = (raw: Rect, sides: WindowSide[], neighbours: Rect[], distance = D) => {
  const x = snapValue(raw.x);
  const y = snapValue(raw.y);
  const onGrid = {
    x,
    y,
    width: Math.max(MIN.width, snapValue(raw.x + raw.width) - x),
    height: Math.max(MIN.height, snapValue(raw.y + raw.height) - y),
  };
  return snapToNeighbours({ raw, onGrid, sides, minSize: MIN, neighbours, distance });
};

describe('snapping to neighbours', () => {
  const anchor = rect(0, 0, 480, 240);

  it('sits one cell clear of a window beside it, with tops lined up, X and Y independently', () => {
    // Dropped 17 units right of one-cell-clear and 20 below the anchor's top.
    const { rect: landed, guides } = move(rect(480 + G + 17, 20, 240, 240), [anchor]);
    expect(landed).toEqual(rect(480 + G, 0, 240, 240));
    // One line across the gap, one through the shared top and one through the shared bottom.
    expect(guides).toContainEqual({ x1: 480, y1: 120, x2: 480 + G, y2: 120 });
    expect(guides).toContainEqual({ x1: 0, y1: 0, x2: 480 + G + 240, y2: 0 });
    expect(guides).toHaveLength(3);
  });

  it('lines up left and right edges with a window above it', () => {
    const below = move(rect(-15, 240 + G + 10, 480, 120), [anchor]).rect;
    expect(below).toEqual(rect(0, 240 + G, 480, 120));
    const rightAligned = move(rect(250, 240 + G + 10, 240, 120), [anchor]).rect;
    expect(rightAligned.x + rightAligned.width).toBe(480);
  });

  it('lands on the grid when no neighbour edge is within the snap distance', () => {
    const raw = rect(480 + G + 40, 30, 240, 240);
    expect(move(raw, [anchor])).toEqual({ rect: snapToGrid(raw), guides: [] });
    // The same drop snaps at a lower zoom, where the distance covers more of the board.
    expect(move(raw, [anchor], 48).rect).toEqual(rect(480 + G, 0, 240, 240));
  });

  it('ignores windows far away across the board', () => {
    const far = rect(0, 240 + NEIGHBOUR_RANGE + 2 * G, 480, 120);
    const raw = rect(15, far.y + far.height + 5000, 480, 120);
    expect(move(raw, [far, anchor]).rect).toEqual(snapToGrid(raw));
  });

  it('resizes the dragged edge to match a neighbour, keeping the opposite edge', () => {
    const above = rect(0, 0, 480, 240);
    const { rect: wider, guides } = resize(rect(0, 264, 465, 240), ['right'], [above]);
    expect(wider).toEqual(rect(0, 264, 480, 240));
    expect(guides).toContainEqual({ x1: 480, y1: 0, x2: 480, y2: 504 });
    // Stretching down to one cell above a window below.
    const lower = rect(600, 600, 240, 240);
    const beside = resize(rect(504, 264, 192, 300), ['bottom'], [lower]).rect;
    expect(beside).toEqual(rect(504, 264, 192, 600 - G - 264));
  });

  it('never resizes below the minimum size to reach a neighbour edge', () => {
    // Lining the right edge up with the neighbour's would leave 72 units, under the minimum.
    const neighbour = rect(-200, -250, 272, 200);
    const { rect: kept } = resize(rect(0, 0, 90, 192), ['right'], [neighbour], 48);
    expect(kept.width).toBe(MIN.width);
    expect(kept.x).toBe(0);
  });

  it('keeps every result on the grid, the opposite edges in place and the minimum size', () => {
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const cell = (span: number) => Math.floor(next() * span) * G;
    for (let run = 0; run < 300; run++) {
      const neighbours = Array.from({ length: 6 }, () =>
        rect(cell(40), cell(40), 96 + cell(20), 96 + cell(20)),
      );
      const raw = rect(next() * 960, next() * 960, 96 + next() * 400, 96 + next() * 400);
      for (const result of [
        move(raw, neighbours, 60),
        resize(raw, ['right', 'bottom'], neighbours, 60),
      ]) {
        for (const value of Object.values(result.rect)) expect(Math.abs(value % G)).toBe(0);
        expect(result.rect.width).toBeGreaterThanOrEqual(MIN.width);
        expect(result.rect.height).toBeGreaterThanOrEqual(MIN.height);
      }
      const resized = resize(raw, ['right', 'bottom'], neighbours, 60).rect;
      expect([resized.x, resized.y]).toEqual([snapValue(raw.x), snapValue(raw.y)]);
    }
  });

  it('can rebuild a tidied layout by dragging each window back roughly where it was', () => {
    const tidied = tidyLayout(
      [rect(0, 0, 480, 360), rect(520, 30, 470, 340), rect(10, 410, 990, 200)].map((r, id) => ({
        id,
        rect: r,
        minSize: MIN,
      })),
    );
    const rects = [...tidied.values()];
    for (const [i, target] of rects.entries()) {
      const others = rects.filter((_, j) => j !== i);
      // Off by up to the snap distance at zoom 0.5, more than grid snapping alone forgives.
      const raw = { ...target, x: target.x + 20, y: target.y - 19 };
      expect(move(raw, others).rect).toEqual(target);
    }
  });
});
