import { describe, expect, it } from 'vitest';
import { CARD_TEXT_PX, cardScale, MIN_LIVE_ZOOM, uiScale } from './overview.ts';

describe('uiScale', () => {
  it('keeps text its own size on screen', () => {
    for (const zoom of [MIN_LIVE_ZOOM, 0.8, 1, 1.7, 4]) {
      expect(uiScale(zoom) * zoom).toBeCloseTo(1);
    }
    expect(uiScale(0.2)).toBe(uiScale(MIN_LIVE_ZOOM));
  });
});

describe('cardScale', () => {
  it('shows 16 px body text at the card text size on screen', () => {
    for (const zoom of [0.2, 0.35, 0.5]) {
      expect(16 * cardScale(zoom) * zoom).toBeCloseTo(CARD_TEXT_PX);
    }
  });
});
