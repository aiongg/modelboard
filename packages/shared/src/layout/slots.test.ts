/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { describe, expect, it } from 'vitest';
import type { Rect } from '../geometry.ts';
import { cellContentRect, cellRect, SLOT_GAP } from './screens.ts';
import { arrangeIntoScreens, moveWindowTo, placeInScreens, planPlacement } from './slotflow.ts';
import {
  dividersOf,
  dropZone,
  fillHole,
  canSplit,
  moveDivider,
  MIN_SLOT_WIDTH,
  presetSlots,
  splitSlot,
  type ScreenPreset,
  type SlotWindow,
} from './slots.ts';

const cell0 = { col: 0, row: 0 };
const cell1 = { col: 1, row: 0 };
const content = cellContentRect(cell0);
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const win = (id: string, rect: Rect, z = 0): SlotWindow<string> => ({ id, rect, z });

describe('presetSlots', () => {
  const presets: ScreenPreset[] = [
    'full',
    'halves',
    'thirds',
    'twoThirdsLeft',
    'twoThirdsRight',
    'quad',
    'mainStack',
  ];
  it.each(presets)('%s tiles the content rect without overlap', (preset) => {
    const slots = presetSlots(preset, cell1);
    const c = cellContentRect(cell1);
    for (const s of slots) {
      expect(s.x).toBeGreaterThanOrEqual(c.x);
      expect(s.y).toBeGreaterThanOrEqual(c.y);
      expect(s.x + s.width).toBeLessThanOrEqual(c.x + c.width);
      expect(s.y + s.height).toBeLessThanOrEqual(c.y + c.height);
    }
    slots.forEach((a, i) => {
      for (const b of slots.slice(i + 1)) expect(overlaps(a, b)).toBe(false);
    });
    const area = slots.reduce((n, s) => n + s.width * s.height, 0);
    expect(area).toBeLessThanOrEqual(c.width * c.height);
  });

  it('mainStack puts the main slot first and stacks n slots on the right', () => {
    const [main, ...stack] = presetSlots('mainStack', cell0, 4);
    expect(stack).toHaveLength(4);
    expect(main!.x).toBe(content.x);
    expect(stack.every((s) => s.x > main!.x + main!.width)).toBe(true);
    expect(stack[3]!.y + stack[3]!.height).toBe(content.y + content.height);
  });
});

describe('dropZone and splitting', () => {
  const r = { x: 0, y: 0, width: 800, height: 400 };
  it('maps outer bands to edges, corners to the nearer edge, the middle to centre', () => {
    expect(dropZone(r, { x: 10, y: 200 })).toBe('left');
    expect(dropZone(r, { x: 790, y: 200 })).toBe('right');
    expect(dropZone(r, { x: 400, y: 10 })).toBe('top');
    expect(dropZone(r, { x: 400, y: 390 })).toBe('bottom');
    expect(dropZone(r, { x: 100, y: 5 })).toBe('top');
    expect(dropZone(r, { x: 400, y: 200 })).toBe('centre');
  });

  it('refuses splits below the minimum size', () => {
    expect(
      canSplit({ x: 0, y: 0, width: 2 * MIN_SLOT_WIDTH + SLOT_GAP, height: 700 }, 'right'),
    ).toBe(true);
    expect(
      canSplit({ x: 0, y: 0, width: 2 * MIN_SLOT_WIDTH + SLOT_GAP - 1, height: 700 }, 'left'),
    ).toBe(false);
    expect(canSplit({ x: 0, y: 0, width: 900, height: 500 }, 'bottom')).toBe(false);
  });

  it('split then fillHole restores the original slot', () => {
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      const { kept, added } = splitSlot(content, side);
      expect(overlaps(kept, added)).toBe(false);
      const grown = fillHole(added, [kept]);
      expect(grown?.get(0)).toEqual(content);
    }
  });
});

describe('fillHole', () => {
  it('returns null when neighbours do not cover a full side', () => {
    const [a, b, c, d] = presetSlots('quad', cell0) as [Rect, Rect, Rect, Rect];
    expect(fillHole(d, [a])).toBeNull();
    expect(fillHole(d, [b, c])?.size).toBe(1);
  });

  it('grows several neighbours that together cover a side', () => {
    const [main, s1, s2, s3] = presetSlots('mainStack', cell0) as [Rect, Rect, Rect, Rect];
    const grown = fillHole(main, [s1, s2, s3]);
    expect([...grown!.keys()]).toEqual([0, 1, 2]);
    expect(grown!.get(0)!.x).toBe(content.x);
  });
});

describe('dividers', () => {
  it('finds one maximal divider across a quad and moves it with snapping and minimum size', () => {
    const slots = presetSlots('quad', cell0);
    const dividers = dividersOf(slots);
    expect(dividers).toHaveLength(2);
    const vertical = dividers.find((d) => d.axis === 'vertical')!;
    expect(vertical.before).toEqual([0, 2]);
    expect(vertical.after).toEqual([1, 3]);
    expect(vertical.from).toBe(content.y);
    expect(vertical.to).toBe(content.y + content.height);

    const snapped = moveDivider(slots, vertical, content.x + content.width / 3 + 10, cell0);
    expect(snapped[0]!.width + SLOT_GAP / 2).toBeCloseTo(content.width / 3, 0);
    expect(snapped[1]!.x).toBe(snapped[0]!.x + snapped[0]!.width + SLOT_GAP);

    const clamped = moveDivider(slots, vertical, content.x + 50, cell0);
    expect(clamped[0]!.width).toBe(MIN_SLOT_WIDTH);
    expect(clamped[1]!.x + clamped[1]!.width).toBe(content.x + content.width);
  });
});

describe('moveWindowTo', () => {
  const [left, right] = presetSlots('halves', cell0) as [Rect, Rect];

  it('joins a slot as the active tab', () => {
    const windows = [win('a', left, 1), win('b', right, 2), win('c', right, 5)];
    const moved = moveWindowTo(windows, 'a', { kind: 'slot', slotRect: right, zone: 'centre' });
    // a left its slot alone, so the whole tab group grows over the hole.
    expect(moved.get('a')).toEqual({ ...content, z: 6 });
    expect(moved.get('b')).toEqual(content);
    expect(moved.get('c')).toEqual(content);
  });

  it('is a no-op on its own slot', () => {
    const windows = [win('a', left, 1), win('b', left, 2)];
    expect(moveWindowTo(windows, 'a', { kind: 'slot', slotRect: left, zone: 'centre' }).size).toBe(
      0,
    );
  });

  it('splits the target on an edge drop and fills the hole it left', () => {
    const [a, b, c] = presetSlots('thirds', cell0) as [Rect, Rect, Rect];
    const windows = [win('a', a), win('b', b), win('c', c)];
    const moved = moveWindowTo(windows, 'a', { kind: 'slot', slotRect: c, zone: 'bottom' });
    expect(moved.get('c')!.height).toBeLessThan(c.height);
    expect(moved.get('a')!.y).toBeGreaterThan(c.y);
    expect(moved.get('b')).toEqual({ ...b, x: content.x, width: b.x + b.width - content.x });
  });

  it('takes an empty cell, and refuses an occupied one', () => {
    const windows = [win('a', content), win('b', presetSlots('full', { col: 2, row: 0 })[0]!)];
    expect(moveWindowTo(windows, 'a', { kind: 'cell', cell: cell1 }).get('a')).toEqual(
      cellContentRect(cell1),
    );
    expect(moveWindowTo(windows, 'a', { kind: 'cell', cell: { col: 2, row: 0 } }).size).toBe(0);
  });
});

describe('placeInScreens', () => {
  it('splits the anchor slot on its longer axis and reports the resize', () => {
    const windows = [win('a', content)];
    const plan = planPlacement({ anchor: content, windows, preferredCell: cell0, count: 1 });
    const { kept, added } = splitSlot(content, 'right');
    expect(plan.rects).toEqual([added]);
    expect(plan.resized.get('a')).toEqual(kept);
  });

  it('keeps splitting beside the first, then spills into the next empty cell', () => {
    const windows = [win('a', content)];
    const rects = placeInScreens({ anchor: content, windows, preferredCell: cell0, count: 5 });
    expect(rects).toHaveLength(5);
    const inCell0 = rects.filter((r) => r.x < cellRect(cell1).x);
    expect(inCell0).toHaveLength(3);
    expect(rects.slice(3).every((r) => r.x >= cellRect(cell1).x)).toBe(true);
  });

  it('falls through to the next empty cell when the anchor cannot split', () => {
    const small = { x: content.x, y: content.y, width: 700, height: 500 };
    const windows = [win('a', small)];
    const rects = placeInScreens({ anchor: small, windows, preferredCell: cell0, count: 2 });
    expect(rects).toEqual(presetSlots('halves', cell1));
  });

  it('without an anchor takes the first empty cell from the preferred one', () => {
    const windows = [win('a', content)];
    expect(placeInScreens({ anchor: null, windows, preferredCell: cell0, count: 1 })).toEqual([
      cellContentRect(cell1),
    ]);
  });
});

describe('arrangeIntoScreens', () => {
  it('lays scattered windows out per cell in position order', () => {
    const c1 = cellRect(cell1);
    const windows = [
      win('b', { x: 900, y: 100, width: 300, height: 300 }),
      win('a', { x: 100, y: 100, width: 300, height: 300 }),
      win('z', { x: c1.x + 500, y: 300, width: 300, height: 300 }),
    ];
    const out = arrangeIntoScreens(windows);
    const halves = presetSlots('halves', cell0);
    expect(out.get('a')).toEqual(halves[0]);
    expect(out.get('b')).toEqual(halves[1]);
    expect(out.get('z')).toEqual(cellContentRect(cell1));
  });

  it('puts windows beyond five in tabs of the last slot', () => {
    const windows = Array.from({ length: 7 }, (_, i) =>
      win(`w${i}`, { x: 100 + i * 50, y: 100, width: 300, height: 300 }),
    );
    const out = arrangeIntoScreens(windows);
    expect(new Set([...out.values()].map((r) => JSON.stringify(r))).size).toBe(5);
    expect(out.get('w6')).toEqual(out.get('w4'));
  });
});
