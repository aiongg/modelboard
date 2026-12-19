import { describe, expect, it } from 'vitest';
import { rowSwipeEnd, rowSwipeMove, rowSwipeStart, type RowSwipe } from './rowSwipe.ts';

const WIDTH = 390;
const SCREEN = 390;

/** The gesture after a finger starting at `x` went through `moves` ([dx, dy, ms]). */
const gesture = (x: number, moves: readonly (readonly [number, number, number])[]): RowSwipe =>
  moves.reduce<RowSwipe>(
    (g, [dx, dy, ms]) => rowSwipeMove(g, dx, dy, ms, WIDTH),
    rowSwipeStart(x, SCREEN),
  );

describe('row swipe', () => {
  it('acts past 35% of the row, locks its direction, and leaves scrolls, holds and the edge alone', () => {
    // Right past the threshold pins, left is Done; short of it snaps back.
    expect(
      rowSwipeEnd(
        gesture(100, [
          [12, 2, 40],
          [140, 6, 120],
        ]),
      ),
    ).toBe('pin');
    expect(
      rowSwipeEnd(
        gesture(300, [
          [-12, 0, 40],
          [-140, 0, 120],
        ]),
      ),
    ).toBe('close');
    expect(
      rowSwipeEnd(
        gesture(100, [
          [12, 0, 40],
          [130, 0, 120],
        ]),
      ),
    ).toBeNull();
    // Coming back under the threshold before letting go cancels.
    expect(
      rowSwipeEnd(
        gesture(100, [
          [150, 0, 80],
          [40, 0, 200],
        ]),
      ),
    ).toBeNull();
    // Once sideways, moving down as well keeps it a swipe.
    expect(
      rowSwipeEnd(
        gesture(100, [
          [12, 0, 40],
          [150, 90, 200],
        ]),
      ),
    ).toBe('pin');
    // Down first is a scroll for good.
    expect(
      gesture(100, [
        [3, 12, 40],
        [200, 12, 200],
      ]),
    ).toEqual({ phase: 'off' });
    // A finger held still belongs to the menu and the drag.
    expect(
      gesture(100, [
        [2, 1, 520],
        [200, 1, 700],
      ]),
    ).toEqual({ phase: 'off' });
    // The system's back gesture owns the screen's edges.
    expect(gesture(8, [[200, 0, 100]])).toEqual({ phase: 'off' });
    expect(gesture(SCREEN - 8, [[-200, 0, 100]])).toEqual({ phase: 'off' });
  });
});
