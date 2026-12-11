import { describe, expect, it } from 'vitest';
import { IDLE_GESTURE, reduceGesture, type GestureEvent } from './gestures.ts';
import { screenToWorld, type Viewport } from './viewport.ts';

const run = (viewport: Viewport, events: GestureEvent[]) =>
  events.reduce((acc, event) => reduceGesture(acc.state, acc.viewport, event), {
    state: IDLE_GESTURE,
    viewport,
  });

describe('reduceGesture', () => {
  it('pinch zooms about the midpoint of the two pointers', () => {
    const start: Viewport = { x: 10, y: 20, zoom: 1 };
    const midpoint = { x: 150, y: 100 };
    const worldAtMid = screenToWorld(start, midpoint);

    const { viewport, state } = run(start, [
      { type: 'down', pointerId: 1, point: { x: 100, y: 100 } },
      { type: 'down', pointerId: 2, point: { x: 200, y: 100 } },
      { type: 'move', pointerId: 1, point: { x: 50, y: 100 } },
      { type: 'move', pointerId: 2, point: { x: 250, y: 100 } },
    ]);

    expect(state.pointers).toHaveLength(2);
    expect(viewport.zoom).toBeCloseTo(2);
    const after = screenToWorld(viewport, midpoint);
    expect(after.x).toBeCloseTo(worldAtMid.x);
    expect(after.y).toBeCloseTo(worldAtMid.y);
  });

  it('continues as a pan without jumping when one finger lifts', () => {
    const { viewport } = run({ x: 0, y: 0, zoom: 1 }, [
      { type: 'down', pointerId: 1, point: { x: 100, y: 100 } },
      { type: 'down', pointerId: 2, point: { x: 200, y: 100 } },
      { type: 'up', pointerId: 1 },
      { type: 'move', pointerId: 2, point: { x: 230, y: 90 } },
    ]);
    expect(viewport).toEqual({ x: 30, y: -10, zoom: 1 });
  });
});
