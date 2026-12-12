import { describe, expect, it } from 'vitest';
import { boundsOf, rectsOverlap } from './grid.ts';
import type { BoardItem } from '../board-item.ts';
import type { AgentId, ItemId } from '../ids.ts';
import type { Timestamp } from '../timestamps.ts';
import { REFLOW_MAX_ROW_WIDTH, reflowLayout } from './reflow.ts';

const G = 24;
const base = (id: string, at: number, x = 100, y = 100, width = 240, height = 120) => ({
  id: id as ItemId,
  boardId: 'b',
  x,
  y,
  width,
  height,
  z: 1,
  createdAt: new Date(at * 1000).toISOString() as Timestamp,
  updatedAt: '' as Timestamp,
});
const agent = (id: string, at: number, x?: number, y?: number, w?: number, h?: number) =>
  ({
    ...base(`w-${id}`, at, x, y, w, h),
    kind: 'agent',
    data: { agentId: id as AgentId },
  }) as BoardItem;
const note = (id: string, at: number, source?: string, x?: number, y?: number) =>
  ({
    ...base(id, at, x, y),
    kind: 'note',
    data: { text: '', color: 'yellow', ...(source && { source: { agentId: source as AgentId } }) },
  }) as BoardItem;
const parents: Record<string, string> = { child: 'root', grand: 'child' };
const parentOf = (a: AgentId) => (parents[a] ?? null) as AgentId | null;
const layout = (items: BoardItem[], aspect = 16 / 9) => reflowLayout(items, parentOf, aspect);
const at = (m: Map<ItemId, { x: number; y: number }>, id: string) => {
  const p = m.get(id as ItemId);
  if (!p) throw new Error(`no position for ${id}`);
  return p;
};

describe('reflowLayout', () => {
  it('puts parent, children by creation, then linked notes in one row', () => {
    const items = [
      note('n1', 5, 'child'),
      agent('child', 3),
      agent('root', 1),
      agent('grand', 4),
      note('n0', 2, 'root'),
    ];
    const m = layout(items);
    const order = ['w-root', 'w-child', 'w-grand', 'n0', 'n1'];
    const xs = order.map((id) => at(m, id).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(order.map((id) => at(m, id).y)).size).toBe(1);
    expect((xs[1] ?? 0) - (xs[0] ?? 0)).toBe(264);
  });

  it('packs family blocks side by side by earliest creation, wrapping to the screen shape', () => {
    const items = [
      agent('b', 9),
      note('solo', 2),
      agent('a', 5),
      note('n', 6, 'a'),
      ...Array.from({ length: 8 }, (_, i) => note(`x${String(i)}`, 20 + i)),
    ];
    const wide = layout(items, 16 / 9);
    expect(at(wide, 'solo')).toEqual({ x: 96, y: 96 });
    expect(at(wide, 'w-a')).toEqual({ x: 96 + 264, y: 96 });
    expect(at(wide, 'n')).toEqual({ x: 96 + 528, y: 96 });
    const b = at(wide, 'w-b');
    expect(b.y > 96 || b.x > 96 + 528).toBe(true);
    const shape = (m: Map<ItemId, { x: number; y: number }>) => {
      const box = boundsOf(items.map((i) => ({ ...i, ...m.get(i.id) })));
      return box ? box.width / box.height : 0;
    };
    const tall = layout(items, 9 / 16);
    expect(shape(wide)).toBeGreaterThan(1);
    expect(shape(tall)).toBeLessThan(1);
    for (const m of [wide, tall]) {
      const rects = items.map((i) => ({ ...i, ...at(m, i.id) }));
      for (const [k, a] of rects.entries())
        for (const b of rects.slice(k + 1)) expect(rectsOverlap(a, b)).toBe(false);
    }
  });

  it('keeps the bounding box top left and snaps to the grid', () => {
    const m = layout([agent('a', 1, 301, 205, 250, 130), note('n', 2, undefined, 500, 777)]);
    expect(at(m, 'w-a')).toEqual({ x: 312, y: 216 });
    for (const p of m.values()) {
      expect(p.x % G).toBe(0);
      expect(p.y % G).toBe(0);
    }
  });

  it('wraps long rows below within the family block and never overlaps', () => {
    const items = [
      agent('root', 0),
      ...Array.from({ length: 14 }, (_, i) => note(`n${i}`, i + 1, 'root')),
    ];
    const m = layout(items);
    const ys = new Set([...m.values()].map((p) => p.y));
    expect(ys.size).toBeGreaterThan(1);
    for (const p of m.values())
      expect(p.x + 240).toBeLessThanOrEqual((100 / G) * G + REFLOW_MAX_ROW_WIDTH + 24);
    const boxes = items.map((i) => ({ ...at(m, i.id), w: i.width, h: i.height }));
    for (const a of boxes)
      for (const b of boxes)
        if (a !== b)
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(
            true,
          );
  });

  it('handles an empty board', () => {
    expect(layout([]).size).toBe(0);
  });
});
