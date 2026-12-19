import { describe, expect, it } from 'vitest';
import {
  placeOnBoard,
  removeFromBoard,
  removeManyFromBoard,
  restoreOnBoard,
  BOARD_SLOTS_MAX,
} from './board-slots.ts';
import type { BoardSlot, BoardSlotRef } from './board-slots.ts';
import type { TaskId } from './ids.ts';

const ref = (n: number): BoardSlotRef => ({
  kind: 'task',
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as TaskId,
});
const board = (...entries: [number, number][]): BoardSlot[] =>
  entries.map(([index, n]) => ({ index, ref: ref(n), pinnedAt: null }));
/** `[index, item]` pairs, for readable expectations. */
const layout = (slots: BoardSlot[] | undefined) =>
  slots?.map((s) => [s.index, Number(s.ref.id.slice(-12))]);

describe('placeOnBoard', () => {
  it('fills an empty slot', () => {
    expect(layout(placeOnBoard(board([0, 1]), ref(2), 3))).toEqual([
      [0, 1],
      [3, 2],
    ]);
  });

  it('shifts the tiles from a taken slot up to the next gap', () => {
    const slots = board([0, 1], [1, 2], [2, 3], [4, 4]);
    expect(layout(placeOnBoard(slots, ref(9), 1))).toEqual([
      [0, 1],
      [1, 9],
      [2, 2],
      [3, 3],
      [4, 4],
    ]);
  });

  it('moves an item already on the board, emptying its old slot first', () => {
    const slots = board([0, 1], [1, 2], [2, 3]);
    expect(layout(placeOnBoard(slots, ref(3), 0))).toEqual([
      [0, 3],
      [1, 1],
      [2, 2],
    ]);
  });

  it('changes nothing when the item is already there, so a retry is harmless', () => {
    const slots = board([0, 1], [1, 2]);
    const once = placeOnBoard(slots, ref(9), 0);
    expect(placeOnBoard(once ?? [], ref(9), 0)).toEqual(once);
  });

  it('shifts tiles past reserved slots and never onto them', () => {
    const slots = board([0, 1], [1, 2], [3, 3]);
    expect(layout(placeOnBoard(slots, ref(9), 0, { reserved: new Set([2]) }))).toEqual([
      [0, 9],
      [1, 1],
      [3, 2],
      [4, 3],
    ]);
    expect(placeOnBoard(slots, ref(9), 2, { reserved: new Set([2]) })).toBeUndefined();
  });

  it('refuses a shift past the last slot', () => {
    const full = Array.from({ length: BOARD_SLOTS_MAX }, (_, i): [number, number] => [i, i + 1]);
    expect(placeOnBoard(board(...full), ref(9999), 0)).toBeUndefined();
  });
});

describe('removeFromBoard', () => {
  it('leaves the slot empty without moving the others', () => {
    expect(layout(removeFromBoard(board([0, 1], [1, 2], [2, 3]), ref(2)))).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });
});

describe('restoreOnBoard', () => {
  it('undoes removing several: same slots, same times, and a second restore changes nothing', () => {
    const at = '2026-12-01T00:00:00.000Z' as BoardSlot['pinnedAt'];
    const slots: BoardSlot[] = [
      { index: 0, ref: ref(1), pinnedAt: null },
      { index: 1, ref: ref(2), pinnedAt: at },
      { index: 2, ref: ref(3), pinnedAt: null },
      { index: 4, ref: ref(4), pinnedAt: at },
    ];
    const removed = slots.filter((s) => s.pinnedAt === at);
    const left = removeManyFromBoard(
      slots,
      removed.map((s) => s.ref),
    );
    expect(layout(left)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    const restored = restoreOnBoard(left, removed);
    expect(restored).toEqual(slots);
    expect(restoreOnBoard(restored, removed)).toEqual(slots);
  });
});
