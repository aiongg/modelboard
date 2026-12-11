import { describe, expect, it } from 'vitest';
import { OVERVIEW_SCALES, READABLE_TEXT_PX, overviewScale } from './overview.ts';

describe('overviewScale', () => {
  it('is 1 while chat text reads at its own size', () => {
    expect(overviewScale(1, 16)).toBe(1);
    expect(overviewScale(11 / 16, 16)).toBe(1);
  });

  it('keeps on-screen text between the readable size and √2 times it', () => {
    for (let zoom = 0.1; zoom < 11 / 16; zoom += 0.01) {
      const px = 16 * overviewScale(zoom, 16) * zoom;
      expect(px).toBeGreaterThanOrEqual(READABLE_TEXT_PX - 1e-9);
      expect(px).toBeLessThan(READABLE_TEXT_PX * Math.SQRT2 + 1e-9);
    }
  });

  it('changes only at a step, and follows the text size', () => {
    expect(overviewScale(0.65, 16)).toBe(overviewScale(0.5, 16));
    expect(overviewScale(0.35, 16)).toBe(2);
    expect(overviewScale(0.65, 14)).toBe(Math.SQRT2);
    expect(overviewScale(0.01, 16)).toBe(OVERVIEW_SCALES.at(-1));
  });
});
