import {
  placeOnBoard,
  removeFromBoard,
  type BoardSlot,
  type BoardSlotRef,
  type TaskId,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { insertAt, navPinWrite, type NavPinDrop } from './navPins.ts';

const ref = (name: string): BoardSlotRef => ({ kind: 'task', id: name as TaskId });
const board = (layout: Record<string, number>): BoardSlot[] =>
  Object.entries(layout).map(([name, index]) => ({ index, ref: ref(name), pinnedAt: null }));
const names = (slots: readonly BoardSlot[]) => slots.map((s) => s.ref.id);

/** Drops `name` on the board as the nav would, the nav showing only `shown`. */
const drop = (slots: BoardSlot[], shown: readonly string[], name: string, at: NavPinDrop) => {
  const visible = slots.filter((s) => shown.includes(s.ref.id));
  const write = navPinWrite(visible, ref(name), at);
  if (write === null) return null;
  if (write.kind === 'remove') return removeFromBoard(slots, ref(name));
  const index =
    write.kind === 'pin'
      ? slots.reduce((gap, s) => (s.index === gap ? gap + 1 : gap), 0)
      : write.index;
  return placeOnBoard(slots, ref(name), index) ?? null;
};

describe('navPinWrite', () => {
  const slots = board({ a: 0, b: 1, hidden: 2, c: 5 });
  const shown = ['a', 'b', 'c', 'x'];

  it('reorders pins, leaving pins the nav does not show in board order', () => {
    expect(names(drop(slots, shown, 'c', { kind: 'pin', at: 0 }) ?? [])).toEqual([
      'c',
      'a',
      'b',
      'hidden',
    ]);
    expect(names(drop(slots, shown, 'a', { kind: 'pin', at: 3 }) ?? [])).toEqual([
      'b',
      'hidden',
      'c',
      'a',
    ]);
    expect(names(drop(slots, shown, 'a', { kind: 'pin', at: 2 }) ?? [])).toEqual([
      'b',
      'hidden',
      'a',
      'c',
    ]);
  });

  it('pins a row at the drop position, or first when nothing is pinned', () => {
    expect(names(drop(slots, shown, 'x', { kind: 'pin', at: 1 }) ?? [])).toEqual([
      'a',
      'x',
      'b',
      'hidden',
      'c',
    ]);
    expect(names(drop([], shown, 'x', { kind: 'pin', at: 0 }) ?? [])).toEqual(['x']);
  });

  it('unpins a pinned row dropped below the pins', () => {
    expect(names(drop(slots, shown, 'b', { kind: 'unpin' }) ?? [])).toEqual(['a', 'hidden', 'c']);
  });

  it('changes nothing for a drop where the row already is', () => {
    expect(drop(slots, shown, 'b', { kind: 'pin', at: 1 })).toBeNull();
    expect(drop(slots, shown, 'b', { kind: 'pin', at: 2 })).toBeNull();
    expect(drop(slots, shown, 'x', { kind: 'unpin' })).toBeNull();
  });
});

describe('insertAt', () => {
  it('counts the rows whose middle is above the pointer', () => {
    expect(insertAt([10, 30, 50], 5)).toBe(0);
    expect(insertAt([10, 30, 50], 31)).toBe(2);
    expect(insertAt([10, 30, 50], 99)).toBe(3);
  });
});
