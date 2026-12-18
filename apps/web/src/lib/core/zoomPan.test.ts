import { describe, expect, it } from 'vitest';
import { FIT, onPicture, panBy, toggleZoom, zoomAt, zoomFrame } from './zoomPan.ts';

// A 2000×1000 picture on a 400×800 phone stage with a 20 px margin: fit scale 0.18.
const made = zoomFrame(
  { width: 2000, height: 1000 },
  { width: 400, height: 800 },
  { x: 20, y: 20, width: 360, height: 760 },
);
if (!made) throw new Error('no frame');
const frame = made;

describe('zoomPan', () => {
  it('fits the picture in the box, and zooms up to 2:1 pixels', () => {
    expect(frame.base).toEqual({ width: 360, height: 180 });
    expect(frame.centre).toEqual({ x: 200, y: 400 });
    expect(frame.maxScale).toBeCloseTo(2 / 0.18);
    expect(frame.closeScale).toBeCloseTo(1 / 0.18);
  });

  it('keeps the picture point under the pinch where it is', () => {
    const view = zoomAt(FIT, frame, { x: 300, y: 420 }, 2);
    // The point 100 px right of the centre and 20 px down moves to 200 and 40; the view shifts
    // back by that much, and the clamp leaves it (the picture is 720 wide, 360 high).
    expect(view).toEqual({ scale: 2, x: -100, y: -20 });
  });

  it('clamps zoom to its range and the picture to the stage', () => {
    expect(zoomAt(FIT, frame, { x: 200, y: 400 }, 0.5)).toEqual(FIT);
    expect(zoomAt(FIT, frame, { x: 200, y: 400 }, 100).scale).toBeCloseTo(frame.maxScale);
    // At 2x the picture is 720 wide: its edges can pan 160 px either way, and it stays inside the
    // stage's height (360 of 800) without leaving it.
    const zoomed = { scale: 2, x: 0, y: 0 };
    expect(panBy(zoomed, frame, 1000, 1000)).toEqual({ scale: 2, x: 160, y: 220 });
    expect(panBy(zoomed, frame, -1000, -1000)).toEqual({ scale: 2, x: -160, y: -220 });
  });

  it('toggles between fit and close on a double tap, and knows what is on the picture', () => {
    const close = toggleZoom(FIT, frame, { x: 200, y: 400 });
    expect(close.scale).toBeCloseTo(frame.closeScale);
    expect(toggleZoom(close, frame, { x: 200, y: 400 })).toEqual(FIT);
    expect(onPicture(FIT, frame, { x: 200, y: 480 })).toBe(true);
    expect(onPicture(FIT, frame, { x: 200, y: 600 })).toBe(false);
  });
});
