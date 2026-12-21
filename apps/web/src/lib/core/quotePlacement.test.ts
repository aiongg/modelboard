import { describe, expect, it } from 'vitest';
import { quoteButtonTop, type Box, type QuotePlacement } from './quotePlacement.ts';

const line = (top: number, left = 20, right = 300): Box => ({
  top,
  bottom: top + 20,
  left,
  right,
});

const placement = (rects: Box[]): QuotePlacement => ({
  rects,
  bounds: {
    top: Math.min(...rects.map((r) => r.top)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
    left: Math.min(...rects.map((r) => r.left)),
    right: Math.max(...rects.map((r) => r.right)),
  },
  top: 0,
  floor: 600,
  gap: 8,
  height: 36,
  edge: 8,
  left: 130,
  right: 190,
});

describe('quoteButtonTop', () => {
  it('goes under the last line when it fits', () => {
    expect(quoteButtonTop(placement([line(100), line(120)]))).toBe(148);
  });

  it('goes above the selection when there is no room below', () => {
    expect(quoteButtonTop(placement([line(540), line(560)]))).toBe(540 - 8 - 36);
  });

  it('takes the edge that covers less text when neither side fits', () => {
    // Full-width lines from the top to the floor, except a short line at the bottom.
    const lines = Array.from({ length: 28 }, (_, i) => line(i * 20));
    lines[27] = line(540, 20, 60);
    expect(quoteButtonTop(placement(lines))).toBe(600 - 36 - 8);
  });
});
