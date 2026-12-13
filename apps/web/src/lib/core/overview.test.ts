import { describe, expect, it } from 'vitest';
import { MIN_LIVE_ZOOM, MIN_PREVIEW_ZOOM, overviewScale, uiScale } from './overview.ts';

describe('uiScale', () => {
  it('keeps text its own size on screen while the window is live', () => {
    for (const zoom of [MIN_LIVE_ZOOM, 0.8, 1, 1.7, 4]) {
      expect(uiScale(zoom) * zoom).toBeCloseTo(1);
    }
  });

  it('stays put under a preview', () => {
    expect(uiScale(0.2)).toBe(uiScale(MIN_LIVE_ZOOM));
  });
});

describe('overviewScale', () => {
  it('shows the window, then a preview at the same text size, then the title', () => {
    expect(overviewScale(MIN_LIVE_ZOOM)).toBe(1);
    expect(overviewScale(0.4)).toBeCloseTo(2.5);
    expect(overviewScale(MIN_PREVIEW_ZOOM)).toBeCloseTo(3);
    expect(overviewScale(0.3)).toBeNull();
  });
});
