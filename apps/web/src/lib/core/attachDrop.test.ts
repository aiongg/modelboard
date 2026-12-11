import type { ItemId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  DWELL_MS,
  NO_DWELL,
  dwellRemaining,
  hitTarget,
  stepDwell,
  type DropCandidate,
} from './attachDrop.ts';

const id = (s: string) => s as ItemId;
const a: DropCandidate = { id: id('a'), rect: { x: 0, y: 0, width: 100, height: 100 }, z: 1 };
const b: DropCandidate = { id: id('b'), rect: { x: 50, y: 50, width: 100, height: 100 }, z: 2 };
const dragged = id('d');

describe('attach drop dwell', () => {
  it('picks the topmost window and never the dragged one', () => {
    expect(hitTarget({ x: 60, y: 60 }, [a, b], dragged)).toBe('b');
    expect(hitTarget({ x: 60, y: 60 }, [b, a], dragged)).toBe('b');
    expect(hitTarget({ x: 60, y: 60 }, [a, b], id('b'))).toBe('a');
    expect(hitTarget({ x: 500, y: 0 }, [a, b], dragged)).toBeNull();
  });

  it('arms after the dwell time over the same window', () => {
    const first = stepDwell(NO_DWELL, { x: 10, y: 10 }, 1000, [a, b], dragged);
    expect(first).toMatchObject({ targetId: 'a', armed: false });
    expect(dwellRemaining(first, 1100)).toBe(DWELL_MS - 100);
    const mid = stepDwell(first, { x: 20, y: 20 }, 1000 + DWELL_MS - 1, [a, b], dragged);
    expect(mid.armed).toBe(false);
    const armed = stepDwell(mid, { x: 20, y: 20 }, 1000 + DWELL_MS, [a, b], dragged);
    expect(armed).toMatchObject({ targetId: 'a', armed: true });
    expect(dwellRemaining(armed, 5000)).toBeNull();
  });

  it('resets on leaving, on another window, and when cancelled', () => {
    const over = stepDwell(NO_DWELL, { x: 10, y: 10 }, 0, [a, b], dragged);
    expect(stepDwell(over, { x: 500, y: 500 }, 300, [a, b], dragged)).toEqual(NO_DWELL);
    expect(stepDwell(over, null, 300, [a, b], dragged)).toEqual(NO_DWELL);
    const moved = stepDwell(over, { x: 60, y: 60 }, 300, [a, b], dragged);
    expect(moved).toMatchObject({ targetId: 'b', since: 300, armed: false });
    const back = stepDwell(NO_DWELL, { x: 10, y: 10 }, 500, [a, b], dragged);
    expect(back.since).toBe(500);
  });
});
