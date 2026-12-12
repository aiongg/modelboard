import { cellContentRect, presetSlots, type Rect } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  cellSlots,
  closeFill,
  dividerLabel,
  dividerLayout,
  holesIn,
  presetLayout,
  slotDropAt,
  tabGroups,
} from './slotLayout.ts';

const cell = { col: 0, row: 0 };
const content = cellContentRect(cell);
const [left, rightHalf] = presetSlots('halves', cell) as [Rect, Rect];
const centre = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const win = (id: string, rect: Rect, z = 1) => ({ id, rect, z });

describe('holesIn', () => {
  it('is the whole content rect of an empty cell', () => {
    expect(holesIn(content, [])).toEqual([content]);
  });

  it('is the uncovered half next to a window', () => {
    expect(holesIn(content, [left])).toEqual([rightHalf]);
  });

  it('never overlaps a window, and keeps the gap from it', () => {
    const odd = [
      { x: 100, y: 80, width: 500, height: 400 },
      { x: 900, y: 600, width: 700, height: 500 },
    ];
    const holes = holesIn(content, odd);
    expect(holes.length).toBeGreaterThan(0);
    for (const h of holes)
      for (const o of odd) {
        const apart =
          h.x >= o.x + o.width + 12 ||
          o.x >= h.x + h.width + 12 ||
          h.y >= o.y + o.height + 12 ||
          o.y >= h.y + h.height + 12;
        expect(apart).toBe(true);
      }
  });
});

describe('slotDropAt', () => {
  const windows = [win('a', left), win('b', rightHalf, 2)];

  it('joins a slot as a tab over its centre, and the neighbour grows into the hole', () => {
    const drop = slotDropAt(windows, 'a', centre(rightHalf));
    expect(drop?.action).toBe('tab');
    expect(drop?.changes.get('a')).toMatchObject(content);
    expect(drop?.changes.get('b')).toMatchObject(content);
  });

  it('splits a slot over its edge band', () => {
    const point = { x: rightHalf.x + rightHalf.width - 10, y: centre(rightHalf).y };
    const drop = slotDropAt(windows, 'a', point);
    expect(drop?.action).toBe('split');
    expect(drop?.landing.x).toBeGreaterThan(rightHalf.x);
  });

  it('fills an empty cell', () => {
    const next = { col: 1, row: 0 };
    const drop = slotDropAt(windows, 'a', centre(cellContentRect(next)));
    expect(drop?.action).toBe('fill');
    expect(drop?.changes.get('a')).toMatchObject(cellContentRect(next));
  });

  it('fills a hole', () => {
    const drop = slotDropAt(
      [win('a', left), win('c', { ...content, x: 5000 })],
      'c',
      centre(rightHalf),
    );
    expect(drop?.target).toEqual({ kind: 'hole', rect: rightHalf });
  });

  it('is null over the window’s own slot', () => {
    expect(slotDropAt(windows, 'a', centre(left))).toBeNull();
  });
});

describe('closeFill', () => {
  it('grows the neighbour over a closed slot', () => {
    expect(closeFill([win('a', left), win('b', rightHalf)], 'a').get('b')).toEqual(content);
  });

  it('changes nothing when the slot keeps a tab', () => {
    expect(closeFill([win('a', left), win('b', left), win('c', rightHalf)], 'a').size).toBe(0);
  });
});

describe('tabGroups', () => {
  it('orders tabs by creation and takes the highest z as active', () => {
    const groups = tabGroups([
      { ...win('b', left, 5), created: '2026-01-02' },
      { ...win('a', left, 1), created: '2026-01-01' },
      { ...win('c', rightHalf, 9), created: '2026-01-03' },
    ]);
    expect(groups).toEqual([{ rect: left, ids: ['a', 'b'], active: 'b' }]);
  });
});

describe('presetLayout', () => {
  it('lays windows out in reading order, extras as tabs of the last slot', () => {
    const [q1, q2, q3] = presetSlots('quad', cell) as [Rect, Rect, Rect];
    const out = presetLayout([win('c', q3), win('b', q2), win('a', q1)], cell, 'halves');
    expect(out.get('a')).toEqual(left);
    expect(out.get('b')).toEqual(rightHalf);
    expect(out.get('c')).toEqual(rightHalf);
  });
});

describe('dividerLayout', () => {
  it('moves the windows on both sides, tabs included', () => {
    const slots = cellSlots([win('a', left), win('b', rightHalf), win('c', rightHalf)], cell);
    const [divider] = slots.dividers;
    if (!divider) throw new Error('no divider');
    const out = dividerLayout(slots, divider, content.x + content.width / 3);
    expect(out.get('a')?.width).toBeLessThan(left.width);
    expect(out.get('b')).toEqual(out.get('c'));
    expect(dividerLabel([left, rightHalf], divider)).toBe('39 | 39');
  });
});
