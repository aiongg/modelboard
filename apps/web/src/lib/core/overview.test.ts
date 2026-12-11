import { describe, expect, it } from 'vitest';
import {
  LIVE_TEXT_PX,
  MAX_UI_SCALE,
  READABLE_TEXT_PX,
  UI_SCALE_SETTLE_MS,
  overviewScale,
  settleUiScale,
  uiScale,
} from './overview.ts';

describe('uiScale', () => {
  it('keeps chat text between 12 and 16 screen pixels while windows are shown', () => {
    for (let zoom = 0.5; zoom <= 4; zoom += 0.01) {
      const px = 16 * uiScale(zoom, 16) * zoom;
      expect(px).toBeGreaterThanOrEqual(LIVE_TEXT_PX.min - 1e-9);
      expect(px).toBeLessThanOrEqual(LIVE_TEXT_PX.max + 1e-9);
    }
  });

  it('shows more when zoomed in and lays out larger when zoomed out', () => {
    expect(uiScale(1.2, 16)).toBeCloseTo(1 / 1.2);
    expect(uiScale(1, 16)).toBe(1);
    expect(uiScale(0.75, 16)).toBe(1);
    expect(uiScale(0.6, 16)).toBeCloseTo(0.75 / 0.6);
    expect(uiScale(0.5, 16)).toBeCloseTo(MAX_UI_SCALE);
  });

  it('stays at its largest under the previews', () => {
    expect(uiScale(0.3, 16)).toBe(MAX_UI_SCALE);
  });
});

describe('overviewScale', () => {
  it('is 1 while the window itself is shown', () => {
    expect(overviewScale(1.2, 16)).toBe(1);
    expect(overviewScale(0.65, 16)).toBe(1);
    expect(overviewScale(0.5, 16)).toBe(1);
  });

  it('keeps preview text between the readable size and √2 times it', () => {
    for (let zoom = 11 / 32; zoom < 0.5; zoom += 0.01) {
      const px = 16 * (overviewScale(zoom, 16) ?? 0) * zoom;
      expect(px).toBeGreaterThanOrEqual(READABLE_TEXT_PX - 1e-9);
      expect(px).toBeLessThan(READABLE_TEXT_PX * Math.SQRT2 + 1e-9);
    }
  });

  it('changes only at a step, and follows the text size', () => {
    expect(overviewScale(0.49, 16)).toBe(Math.SQRT2);
    expect(overviewScale(0.4, 16)).toBe(2);
    expect(overviewScale(0.35, 16)).toBe(2);
    expect(overviewScale(0.6, 14)).toBe(1);
    expect(overviewScale(0.56, 14)).toBe(Math.SQRT2);
    expect(overviewScale(0.3, 16)).toBeNull();
  });
});

describe('settleUiScale', () => {
  it('keeps the shown scale while the zoom moves, then takes the new one', () => {
    expect(settleUiScale(1, 0.8, 0)).toEqual({ scale: 1, wait: UI_SCALE_SETTLE_MS });
    expect(settleUiScale(1, 0.8, 150)).toEqual({ scale: 1, wait: UI_SCALE_SETTLE_MS - 150 });
    expect(settleUiScale(1, 0.8, UI_SCALE_SETTLE_MS)).toEqual({ scale: 0.8, wait: null });
  });

  it('does not reflow for rounding noise', () => {
    const target = 1 / 1.2;
    expect(settleUiScale(target, target * (1 + 1e-9), 0)).toEqual({ scale: target, wait: null });
  });
});
