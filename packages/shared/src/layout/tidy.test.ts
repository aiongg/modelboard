import { describe, expect, it } from 'vitest';
import type { Rect, Size } from '../geometry.ts';
import { GRID_SIZE as G, rectsOverlap } from './grid.ts';
import { TIDY_NEAR_GAP, tidyLayout, type TidyWindow } from './tidy.ts';

const MIN: Size = { width: 96, height: 96 };
const win = (id: string, x: number, y: number, width: number, height: number) => ({
  id,
  rect: { x, y, width, height },
  minSize: MIN,
});
const tidy = (windows: TidyWindow<string>[]) => tidyLayout(windows);
const at = (layout: Map<string, Rect>, id: string): Rect => {
  const rect = layout.get(id);
  if (!rect) throw new Error(`no rect for ${id}`);
  return rect;
};
const again = (layout: Map<string, Rect>) =>
  tidy([...layout].map(([id, rect]) => ({ id, rect, minSize: MIN })));

/** Deterministic pseudo-random numbers, so a failing layout can be reproduced. */
const random = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

/** Windows anywhere, or only where they don't overlap and are at least their minimum size. */
const randomLayout = (next: () => number, overlapping: boolean): TidyWindow<string>[] => {
  const smallest = overlapping ? 40 : MIN.width;
  const count = 2 + Math.floor(next() * 24);
  const spread = 300 + next() * 3000;
  const windows: TidyWindow<string>[] = [];
  for (let tries = 0; windows.length < count && tries < 1000; tries++) {
    const rect = {
      x: next() * spread,
      y: next() * spread,
      width: smallest + next() * 600,
      height: smallest + next() * 700,
    };
    if (overlapping || windows.every((w) => !rectsOverlap(w.rect, rect)))
      windows.push({ id: `w${String(windows.length)}`, rect, minSize: MIN });
  }
  return windows;
};

const expectClean = (input: TidyWindow<string>[], layout: Map<string, Rect>) => {
  const rects = [...layout.values()];
  for (const [i, a] of rects.entries()) {
    expect([a.x, a.y, a.width, a.height].every((v) => Number.isInteger(v / G))).toBe(true);
    expect(a.width).toBeGreaterThanOrEqual(MIN.width);
    expect(a.height).toBeGreaterThanOrEqual(MIN.height);
    for (const b of rects.slice(i + 1)) expect(rectsOverlap(a, b)).toBe(false);
  }
  expect(layout.size).toBe(input.length);
};

describe('tidyLayout', () => {
  it('lines up a loose row: same tops, same sizes, one-cell gaps, first window in place', () => {
    const layout = tidy([
      win('a', 0, 0, 480, 600),
      win('b', 530, 13, 500, 610),
      win('c', 1100, -20, 470, 590),
    ]);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => at(layout, id)) as [Rect, Rect, Rect];
    expect(a.x).toBe(0);
    expect(new Set([a.y, b.y, c.y]).size).toBe(1);
    expect(Math.abs(a.y)).toBeLessThanOrEqual(2 * G);
    expect(new Set([a.width, b.width, c.width, a.height, b.height, c.height])).toEqual(
      new Set([504, 600]),
    );
    expect(b.x - (a.x + a.width)).toBe(G);
    expect(c.x - (b.x + b.width)).toBe(G);
  });

  it('lines up the left edges of a loose column', () => {
    const layout = tidy([win('top', 0, 0, 480, 240), win('below', 30, 300, 480, 240)]);
    expect(at(layout, 'below')).toEqual({ x: 0, y: 264, width: 480, height: 240 });
    expect(at(layout, 'top')).toEqual({ x: 0, y: 0, width: 480, height: 240 });
  });

  it('keeps clearly different sizes', () => {
    const layout = tidy([win('agent', 0, 0, 480, 600), win('note', 504, 0, 192, 192)]);
    expect(at(layout, 'agent')).toEqual({ x: 0, y: 0, width: 480, height: 600 });
    expect(at(layout, 'note')).toEqual({ x: 504, y: 0, width: 192, height: 192 });
  });

  it('keeps distant groups apart', () => {
    const farX = 552 + 480 + TIDY_NEAR_GAP + 10 * G;
    const layout = tidy([
      win('a', 0, 0, 480, 600),
      win('b', 552, 0, 480, 600),
      win('c', farX, 0, 480, 600),
    ]);
    expect(at(layout, 'b').x).toBe(504);
    expect(at(layout, 'c').x).toBe(farX);
  });

  it('pushes overlapping windows apart in their order', () => {
    const layout = tidy([win('left', 0, 0, 240, 240), win('right', 120, 24, 240, 240)]);
    expect(at(layout, 'left')).toEqual({ x: 0, y: 0, width: 240, height: 240 });
    expect(at(layout, 'right')).toEqual({ x: 264, y: 0, width: 240, height: 240 });
  });

  it('separates windows stacked exactly on top of each other', () => {
    const windows = [win('a', 0, 0, 192, 192), win('b', 0, 0, 192, 192), win('c', 0, 0, 192, 192)];
    expectClean(windows, tidy(windows));
  });

  it('never makes a window smaller than its kind allows', () => {
    const layout = tidyLayout([
      { id: 'n', rect: { x: 0, y: 0, width: 50, height: 300 }, minSize: MIN },
    ]);
    expect(at(layout, 'n').width).toBe(96);
  });

  it('leaves a tidy layout alone and moves only the window that strayed', () => {
    const grid = [
      win('a', 0, 0, 480, 600),
      win('b', 504, 0, 480, 600),
      win('c', 0, 624, 480, 600),
      win('d', 504, 624, 480, 600),
    ];
    const tidyGrid = tidy(grid);
    for (const w of grid) expect(at(tidyGrid, w.id)).toEqual(w.rect);
    const strayed = tidy(grid.map((w) => (w.id === 'd' ? win('d', 530, 650, 480, 600) : w)));
    for (const w of grid) expect(at(strayed, w.id)).toEqual(w.rect);
  });

  it('changes nothing when run on its own result', () => {
    const messy = [
      [win('a', 0, 0, 480, 600), win('b', 530, 13, 500, 610), win('c', 1100, -20, 470, 590)],
      [win('a', 0, 0, 192, 192), win('b', 0, 0, 192, 192), win('c', 50, 40, 300, 192)],
      [win('a', 0, 0, 480, 600), win('n', 470, 590, 192, 192), win('f', -100, 610, 576, 720)],
    ];
    for (const windows of messy) {
      const once = tidy(windows);
      expect(again(once)).toEqual(once);
    }
  });

  it('is idempotent and clean on random layouts', () => {
    const next = random(42);
    for (let n = 0; n < 300; n++) {
      const windows = randomLayout(next, true);
      const once = tidy(windows);
      expectClean(windows, once);
      expect(again(once)).toEqual(once);
    }
  });

  it('keeps neighbours in order on random layouts without overlaps', () => {
    // Neighbours: windows less than TIDY_NEAR_GAP apart across the direction compared.
    const apart = (a0: number, a1: number, b0: number, b1: number) => Math.max(b0 - a1, a0 - b1);
    const next = random(7);
    for (let n = 0; n < 100; n++) {
      const windows = randomLayout(next, false);
      const layout = tidy(windows);
      for (const { id: pId, rect: p } of windows) {
        for (const { id: qId, rect: q } of windows) {
          const before = (pos: 'x' | 'y') => {
            expect(at(layout, pId)[pos]).toBeLessThan(at(layout, qId)[pos]);
          };
          if (
            p.x + p.width <= q.x &&
            apart(p.y, p.y + p.height, q.y, q.y + q.height) <= TIDY_NEAR_GAP
          )
            before('x');
          if (
            p.y + p.height <= q.y &&
            apart(p.x, p.x + p.width, q.x, q.x + q.width) <= TIDY_NEAR_GAP
          )
            before('y');
        }
      }
    }
  });

  it('handles an empty board', () => {
    expect(tidy([]).size).toBe(0);
  });
});
