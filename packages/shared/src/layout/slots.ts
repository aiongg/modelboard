// Slot operations: pure layout rules for windows tiling a screen cell. See cellRect in screens.ts.
import type { Point, Rect } from '../geometry.ts';
import { cellContentRect, SLOT_GAP, type ScreenCell } from './screens.ts';
import { EPS, must, near } from './slotutil.ts';

export const MIN_SLOT_WIDTH = 400;
export const MIN_SLOT_HEIGHT = 300;
/** Distance within which a divider snaps to a fraction of the content rect. */
const SNAP_DISTANCE = 24;
const SNAP_FRACTIONS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4] as const;

export interface SlotWindow<Id> {
  readonly id: Id;
  readonly rect: Rect;
  readonly z: number;
}

export interface Slot<Id> {
  readonly rect: Rect;
  /** Ordered by z ascending; the active tab is the last. */
  readonly ids: Id[];
}

const rectKey = (r: Rect): string => `${r.x},${r.y},${r.width},${r.height}`;

type Axis = 'x' | 'y';
const other = (a: Axis): Axis => (a === 'x' ? 'y' : 'x');
const len = (r: Rect, a: Axis): number => (a === 'x' ? r.width : r.height);
const end = (r: Rect, a: Axis): number => r[a] + len(r, a);
const withSpan = (r: Rect, a: Axis, start: number, stop: number): Rect =>
  a === 'x' ? { ...r, x: start, width: stop - start } : { ...r, y: start, height: stop - start };

/** Windows with exactly equal rects share a slot. */
export function slotsOf<Id>(windows: readonly SlotWindow<Id>[]): Slot<Id>[] {
  const byRect = new Map<string, { rect: Rect; members: SlotWindow<Id>[] }>();
  for (const w of windows) {
    const key = rectKey(w.rect);
    const entry = byRect.get(key);
    if (entry) entry.members.push(w);
    else byRect.set(key, { rect: w.rect, members: [w] });
  }
  return [...byRect.values()].map(({ rect, members }) => ({
    rect,
    ids: members.toSorted((a, b) => a.z - b.z).map((m) => m.id),
  }));
}

// ---- Presets ---------------------------------------------------------------------------------

export type ScreenPreset =
  'full' | 'halves' | 'thirds' | 'twoThirdsLeft' | 'twoThirdsRight' | 'quad' | 'mainStack';

/** Splits `total` into weighted whole-unit spans with `SLOT_GAP` between; the last takes the rest. */
function spans(start: number, total: number, weights: readonly number[]): [number, number][] {
  const room = total - SLOT_GAP * (weights.length - 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  const out: [number, number][] = [];
  let at = start;
  weights.forEach((w, i) => {
    const size = i === weights.length - 1 ? start + total - at : Math.round((room * w) / sum);
    out.push([at, size]);
    at += size + SLOT_GAP;
  });
  return out;
}

const grid = (c: Rect, cols: readonly number[], rows: readonly number[]): Rect[] =>
  spans(c.y, c.height, rows).flatMap(([y, height]) =>
    spans(c.x, c.width, cols).map(([x, width]) => ({ x, y, width, height })),
  );

/** Slot rects tiling the cell's content rect, left to right then top to bottom. */
export function presetSlots(preset: ScreenPreset, cell: ScreenCell, stackCount = 3): Rect[] {
  const c = cellContentRect(cell);
  switch (preset) {
    case 'full':
      return [c];
    case 'halves':
      return grid(c, [1, 1], [1]);
    case 'thirds':
      return grid(c, [1, 1, 1], [1]);
    case 'twoThirdsLeft':
      return grid(c, [2, 1], [1]);
    case 'twoThirdsRight':
      return grid(c, [1, 2], [1]);
    case 'quad':
      return grid(c, [1, 1], [1, 1]);
    case 'mainStack': {
      const n = Math.min(4, Math.max(1, Math.round(stackCount)));
      const [[mx, mw], [sx, sw]] = spans(c.x, c.width, [3, 2]) as [
        [number, number],
        [number, number],
      ];
      const main = { x: mx, y: c.y, width: mw, height: c.height };
      const stack = spans(c.y, c.height, Array<number>(n).fill(1)).map(([y, height]) => ({
        x: sx,
        y,
        width: sw,
        height,
      }));
      return [main, ...stack];
    }
  }
}

// ---- Drop zones and splitting ----------------------------------------------------------------

export type DropZone = 'left' | 'right' | 'top' | 'bottom' | 'centre';
type Side = Exclude<DropZone, 'centre'>;

/** The outer quarter of each axis is an edge band; a corner goes to the nearer edge. */
export function dropZone(slotRect: Rect, point: Point): DropZone {
  const nx = (point.x - slotRect.x) / slotRect.width;
  const ny = (point.y - slotRect.y) / slotRect.height;
  const distances: [Side, number][] = [
    ['left', nx],
    ['right', 1 - nx],
    ['top', ny],
    ['bottom', 1 - ny],
  ];
  const [side, d] = distances.reduce((a, b) => (b[1] < a[1] ? b : a));
  return d < 0.25 ? side : 'centre';
}

export function canSplit(slotRect: Rect, side: Side): boolean {
  return side === 'left' || side === 'right'
    ? (slotRect.width - SLOT_GAP) / 2 >= MIN_SLOT_WIDTH
    : (slotRect.height - SLOT_GAP) / 2 >= MIN_SLOT_HEIGHT;
}

/** Halves the slot; `added` is the half on `side`. */
export function splitSlot(slotRect: Rect, side: Side): { kept: Rect; added: Rect } {
  const a: Axis = side === 'left' || side === 'right' ? 'x' : 'y';
  const first = Math.floor((len(slotRect, a) - SLOT_GAP) / 2);
  const mid = slotRect[a] + first;
  const low = withSpan(slotRect, a, slotRect[a], mid);
  const high = withSpan(slotRect, a, mid + SLOT_GAP, end(slotRect, a));
  return side === 'left' || side === 'top'
    ? { kept: high, added: low }
    : { kept: low, added: high };
}

// ---- Holes -----------------------------------------------------------------------------------

/**
 * Grows the neighbours on one side of an emptied slot so they cover it. A side works when its
 * neighbours lie within the hole's span and together cover all of it. Tries left, right, top, bottom.
 * Returns slot index -> new rect, or null when no side works.
 */
export function fillHole(hole: Rect, slots: readonly Rect[]): Map<number, Rect> | null {
  const attempts: [Axis, 'before' | 'after'][] = [
    ['x', 'before'],
    ['x', 'after'],
    ['y', 'before'],
    ['y', 'after'],
  ];
  for (const [a, where] of attempts) {
    const c = other(a);
    const found: number[] = [];
    slots.forEach((s, i) => {
      const touching =
        where === 'before'
          ? near(end(s, a) + SLOT_GAP, hole[a])
          : near(s[a], end(hole, a) + SLOT_GAP);
      if (touching && s[c] >= hole[c] - EPS && end(s, c) <= end(hole, c) + EPS) found.push(i);
    });
    if (found.length === 0) continue;
    found.sort((i, j) => must(slots[i])[c] - must(slots[j])[c]);
    let at = hole[c];
    let covered = true;
    for (const i of found) {
      if (!near(must(slots[i])[c], at)) covered = false;
      at = end(must(slots[i]), c) + SLOT_GAP;
    }
    if (!covered || !near(at - SLOT_GAP, end(hole, c))) continue;
    const grown = new Map<number, Rect>();
    for (const i of found) {
      const s = must(slots[i]);
      grown.set(
        i,
        where === 'before'
          ? withSpan(s, a, s[a], end(hole, a))
          : withSpan(s, a, hole[a], end(s, a)),
      );
    }
    return grown;
  }
  return null;
}

// ---- Dividers --------------------------------------------------------------------------------

export interface Divider {
  /** A vertical divider separates slots left from right. */
  readonly axis: 'vertical' | 'horizontal';
  /** Centre of the gap, on the axis it moves along. */
  readonly position: number;
  /** Extent along the divider. */
  readonly from: number;
  readonly to: number;
  /** Slot indexes left of / above the divider, and right of / below it. */
  readonly before: number[];
  readonly after: number[];
}

/** Maximal shared edges: segments on one line, joined across the gap between stacked slots. */
export function dividersOf(slots: readonly Rect[]): Divider[] {
  const out: Divider[] = [];
  for (const a of ['x', 'y'] as const) {
    const c = other(a);
    const lines: {
      position: number;
      from: number;
      to: number;
      before: Set<number>;
      after: Set<number>;
    }[] = [];
    for (const [i, s] of slots.entries()) {
      for (const [j, t] of slots.entries()) {
        if (!near(end(s, a) + SLOT_GAP, t[a])) continue;
        const from = Math.max(s[c], t[c]);
        const to = Math.min(end(s, c), end(t, c));
        if (to - from <= EPS) continue;
        const position = end(s, a) + SLOT_GAP / 2;
        const line = lines.find(
          (l) =>
            near(l.position, position) &&
            from <= l.to + SLOT_GAP + EPS &&
            to >= l.from - SLOT_GAP - EPS,
        );
        if (line) {
          line.from = Math.min(line.from, from);
          line.to = Math.max(line.to, to);
          line.before.add(i);
          line.after.add(j);
        } else lines.push({ position, from, to, before: new Set([i]), after: new Set([j]) });
      }
    }
    for (const l of lines)
      out.push({
        axis: a === 'x' ? 'vertical' : 'horizontal',
        position: l.position,
        from: l.from,
        to: l.to,
        before: [...l.before].sort((p, q) => p - q),
        after: [...l.after].sort((p, q) => p - q),
      });
  }
  return out;
}

/** Moves a divider to `position`, snapping to quarters, thirds and halves and keeping minimum sizes. */
export function moveDivider(
  slots: readonly Rect[],
  divider: Divider,
  position: number,
  cell: ScreenCell,
): Rect[] {
  const a: Axis = divider.axis === 'vertical' ? 'x' : 'y';
  const content = cellContentRect(cell);
  const min = a === 'x' ? MIN_SLOT_WIDTH : MIN_SLOT_HEIGHT;
  let p = position;
  let best = SNAP_DISTANCE;
  for (const f of SNAP_FRACTIONS) {
    const target = content[a] + f * len(content, a);
    if (Math.abs(target - position) <= best) {
      best = Math.abs(target - position);
      p = target;
    }
  }
  const low = Math.max(...divider.before.map((i) => must(slots[i])[a] + min + SLOT_GAP / 2));
  const high = Math.min(...divider.after.map((i) => end(must(slots[i]), a) - min - SLOT_GAP / 2));
  if (low > high) return [...slots];
  p = Math.round(Math.min(high, Math.max(low, p)));
  return slots.map((s, i) => {
    if (divider.before.includes(i)) return withSpan(s, a, s[a], p - SLOT_GAP / 2);
    if (divider.after.includes(i)) return withSpan(s, a, p + SLOT_GAP / 2, end(s, a));
    return s;
  });
}
