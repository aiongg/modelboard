import type { BoardSlot, BoardSlotRef, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  draggedSlots,
  dragTarget,
  edgeScrollStep,
  EDGE_SCROLL_MAX,
  flipOffsets,
  shownSlotCount,
  startedAsChat,
  tileText,
} from './boardGrid.ts';
import { clipInsets, ZoomHandoff, ZOOM_HANDOFF_MS } from './zoomHandoff.ts';

const ref = (id: string): BoardSlotRef => ({ kind: 'task', id: id as TaskId });
const slot = (index: number, id: string): BoardSlot => ({ index, ref: ref(id), pinnedAt: null });
const order = (slots: readonly BoardSlot[]) => slots.map((s) => `${String(s.index)}:${s.ref.id}`);

describe('shownSlotCount', () => {
  it('shows the rows up to the last tile and one empty row', () => {
    expect(shownSlotCount([])).toBe(4);
    expect(shownSlotCount([slot(0, 'a')])).toBe(8);
    expect(shownSlotCount([slot(3, 'a')])).toBe(8);
    expect(shownSlotCount([slot(4, 'a')])).toBe(12);
  });
});

describe('draggedSlots', () => {
  const board = [slot(0, 'a'), slot(1, 'b'), slot(2, 'c'), slot(4, 'd')];

  it('shifts the tiles from the slot under the pointer along to the next gap', () => {
    expect(order(draggedSlots(board, { ref: ref('d'), over: 1 }))).toEqual([
      '0:a',
      '1:d',
      '2:b',
      '3:c',
    ]);
  });

  it('brings a row from the side nav in the same way', () => {
    expect(order(draggedSlots(board, { ref: ref('n'), over: 0 }))).toEqual([
      '0:n',
      '1:a',
      '2:b',
      '3:c',
      '4:d',
    ]);
  });

  it('leaves the board alone while the pointer is over no slot', () => {
    expect(draggedSlots(board, { ref: ref('a'), over: null })).toBe(board);
    expect(draggedSlots(board, null)).toBe(board);
  });
});

describe('edgeScrollStep', () => {
  it('scrolls faster the closer the pointer is to an edge, and not in the middle', () => {
    expect(edgeScrollStep(500, 0, 1000)).toBe(0);
    expect(edgeScrollStep(0, 0, 1000)).toBe(-EDGE_SCROLL_MAX);
    expect(edgeScrollStep(1000, 0, 1000)).toBe(EDGE_SCROLL_MAX);
    const near = edgeScrollStep(990, 0, 1000);
    const nearer = edgeScrollStep(999, 0, 1000);
    expect(near).toBeGreaterThan(0);
    expect(nearer).toBeGreaterThan(near);
  });
});

describe('dragTarget', () => {
  it('keeps the slot across the gaps between slots and drops it off the grid', () => {
    const hits = [{ slot: 1 }, 'gap', 'gap', { slot: 2 }, 'gap', null, 'gap'] as const;
    let target: number | null = null;
    const targets = hits.map((hit) => (target = dragTarget(hit, target)));
    expect(targets).toEqual([1, 1, 1, 2, 2, null, null]);
  });
});

describe('flipOffsets', () => {
  it('lists only what moved, by how far back it must be drawn', () => {
    const box = (x: number, y: number) => ({ x, y, width: 10, height: 10 });
    const before = new Map([
      ['a', box(0, 0)],
      ['b', box(20, 0)],
    ]);
    const after = new Map([
      ['a', box(0, 0)],
      ['b', box(0, 30)],
      ['new', box(5, 5)],
    ]);
    expect([...flipOffsets(before, after)]).toEqual([['b', { dx: 20, dy: -30 }]]);
  });
});

describe('startedAsChat', () => {
  it('is true when a session is older than the task', () => {
    expect(startedAsChat('2026-01-02', [{ createdAt: '2026-01-01' }])).toBe(true);
    expect(startedAsChat('2026-01-02', [{ createdAt: '2026-01-03' }])).toBe(false);
    expect(startedAsChat('2026-01-02', [])).toBe(false);
  });
});

describe('tileText', () => {
  it('drops Markdown marks and keeps the words', () => {
    expect(tileText('## Plan\n\n- **Fix** the [login](http://x) in `auth.ts`\n- [x] done')).toBe(
      'Plan\nFix the login in auth.ts\ndone',
    );
  });
});

describe('ZoomHandoff', () => {
  const box = { x: 1, y: 2, width: 3, height: 4 };

  it('hands the tile a view opens from to that view, once, while fresh', () => {
    let now = 0;
    const handoff = new ZoomHandoff(() => now);
    handoff.open('task:a', box);
    expect(handoff.take('task:b')).toBeNull();
    expect(handoff.take('task:a')).toEqual(box);
    expect(handoff.take('task:a')).toBeNull();
    handoff.open('task:a', box);
    now = ZOOM_HANDOFF_MS + 1;
    expect(handoff.take('task:a')).toBeNull();
  });

  it('tells the board, once, which view it returns from', () => {
    const handoff = new ZoomHandoff();
    handoff.viewed('chat:c');
    expect(handoff.takeReturn()).toBe('chat:c');
    expect(handoff.takeReturn()).toBeNull();
  });
});

describe('clipInsets', () => {
  it('clips a container down to a rect inside it', () => {
    expect(
      clipInsets(
        { x: 100, y: 50, width: 800, height: 600 },
        { x: 150, y: 100, width: 200, height: 250 },
      ),
    ).toEqual({ top: 50, right: 550, bottom: 300, left: 50 });
  });
});
