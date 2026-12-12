import { describe, expect, it } from 'vitest';
import { landResize, resizeRect, snapMovedRect, snapResizedRect } from './windowGeometry.ts';

const min = { width: 96, height: 96 };
const start = { x: 0, y: 0, width: 192, height: 192 };

describe('window geometry', () => {
  it('resizes from the west edge without moving the east edge, clamped to the minimum', () => {
    expect(resizeRect(start, 'w', { x: 30, y: 99 }, min)).toEqual({
      x: 30,
      y: 0,
      width: 162,
      height: 192,
    });
    expect(resizeRect(start, 'nw', { x: 500, y: 500 }, min)).toEqual({
      x: 96,
      y: 96,
      width: 96,
      height: 96,
    });
  });

  it('snaps resized edges to the grid and lets the dragged edge give way to the minimum', () => {
    expect(snapResizedRect({ x: 0, y: 0, width: 200, height: 180 }, 'se', min)).toEqual({
      x: 0,
      y: 0,
      width: 192,
      height: 192,
    });
    // An odd minimum rounds up to whole cells; the fixed east edge stays at 192.
    expect(
      snapResizedRect({ x: 92, y: 0, width: 100, height: 192 }, 'w', { width: 100, height: 96 }),
    ).toEqual({
      x: 72,
      y: 0,
      width: 120,
      height: 192,
    });
  });

  it('snaps a moved window to the grid', () => {
    expect(snapMovedRect({ x: 13, y: -13, width: 192, height: 192 }, min)).toEqual({
      x: 24,
      y: -24,
      width: 192,
      height: 192,
    });
  });

  it('snaps the dragged edge to a neighbour within the same screen distance at any zoom', () => {
    const above = { x: 0, y: -240, width: 480, height: 216 };
    const dragged = { x: 32, y: 0, width: 472, height: 192 };
    // 32 world units is 32 screen pixels at zoom 1, too far: the grid decides.
    expect(landResize(dragged, 'w', min, { neighbours: [above], zoom: 1 })).toEqual({
      rect: { x: 24, y: 0, width: 480, height: 192 },
      guides: [],
    });
    // At zoom 0.5 it is 16 screen pixels: the left edge lines up, the right edge stays.
    expect(landResize(dragged, 'w', min, { neighbours: [above], zoom: 0.5 })).toEqual({
      rect: { x: 0, y: 0, width: 504, height: 192 },
      guides: [{ x1: 0, y1: -240, x2: 0, y2: 192 }],
    });
  });
});
