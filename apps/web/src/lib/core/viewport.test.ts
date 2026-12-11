import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, MIN_ZOOM, screenToWorld, zoomAt, type Viewport } from './viewport.ts';

describe('zoomAt', () => {
  const viewport: Viewport = { x: 120, y: -40, zoom: 1.5 };
  const anchor = { x: 300, y: 200 };

  it('keeps the world point under the anchor fixed on screen', () => {
    const before = screenToWorld(viewport, anchor);
    const zoomed = zoomAt(viewport, anchor, 1.7);
    expect(zoomed.zoom).toBeCloseTo(2.55);
    const after = screenToWorld(zoomed, anchor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('clamps to the zoom range and still keeps the anchor fixed', () => {
    const before = screenToWorld(viewport, anchor);
    const maxed = zoomAt(viewport, anchor, 100);
    expect(maxed.zoom).toBe(MAX_ZOOM);
    expect(screenToWorld(maxed, anchor).x).toBeCloseTo(before.x);
    expect(zoomAt(viewport, anchor, 0.001).zoom).toBe(MIN_ZOOM);
  });
});
