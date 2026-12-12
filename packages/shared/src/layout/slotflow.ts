// Moving, placing and arranging windows in slots. Builds on the slot rules in slots.ts.
import type { Rect } from '../geometry.ts';
import {
  canSplit,
  fillHole,
  presetSlots,
  slotsOf,
  splitSlot,
  type DropZone,
  type SlotWindow,
} from './slots.ts';
import { EPS, must, near, sameRect } from './slotutil.ts';
import { cellContentRect, cellKey, cellOf, SLOT_GAP, type ScreenCell } from './screens.ts';

const MAX_SLOTS_PER_SPLIT_CELL = 4;
const MAX_PER_CELL = 5;
const MAX_CELL_SCAN = 1000;

export type DropTarget =
  | { readonly kind: 'slot'; readonly slotRect: Rect; readonly zone: DropZone }
  | { readonly kind: 'cell'; readonly cell: ScreenCell }
  | { readonly kind: 'hole'; readonly rect: Rect };

export type RectChange = Rect & { z?: number };

/**
 * Every rect change needed to drop window `id` on `target`: the moved window, the tabs of a split
 * slot, and the neighbours that grow into the hole the window leaves. A tab join sets the moved
 * window's z above its new group. A drop that changes nothing, or is refused, gives an empty map.
 */
export function moveWindowTo<Id>(
  windows: readonly SlotWindow<Id>[],
  id: Id,
  target: DropTarget,
): Map<Id, RectChange> {
  const moved = windows.find((w) => w.id === id);
  const none = new Map<Id, RectChange>();
  if (!moved) return none;
  const rest = windows.filter((w) => w.id !== id);
  const leavesHole = !rest.some((w) => sameRect(w.rect, moved.rect));
  const work = new Map<Id, Rect>(windows.map((w) => [w.id, w.rect]));
  let movedRect: Rect;
  let z: number | undefined;

  if (target.kind === 'slot') {
    const group = rest.filter((w) => sameRect(w.rect, target.slotRect));
    if (target.zone === 'centre') {
      if (sameRect(moved.rect, target.slotRect)) return none;
      movedRect = target.slotRect;
      if (group.length > 0) z = Math.max(...group.map((w) => w.z)) + 1;
    } else {
      if (!canSplit(target.slotRect, target.zone)) return none;
      if (sameRect(moved.rect, target.slotRect) && group.length === 0) return none;
      const { kept, added } = splitSlot(target.slotRect, target.zone);
      for (const w of group) work.set(w.id, kept);
      movedRect = added;
    }
  } else if (target.kind === 'cell') {
    if (rest.some((w) => cellKey(cellOf(w.rect)) === cellKey(target.cell))) return none;
    movedRect = cellContentRect(target.cell);
  } else {
    if (sameRect(moved.rect, target.rect)) return none;
    movedRect = target.rect;
  }
  work.set(id, movedRect);

  if (leavesHole) {
    const home = cellKey(cellOf(moved.rect));
    const rects = slotsOf(
      windows
        .map((w) => ({ id: w.id, rect: must(work.get(w.id)), z: w.z }))
        .filter((w) => cellKey(cellOf(w.rect)) === home),
    ).map((s) => s.rect);
    const grown = fillHole(moved.rect, rects);
    if (grown) {
      for (const w of windows) {
        const r = must(work.get(w.id));
        const i = rects.findIndex((s) => sameRect(s, r));
        if (i >= 0 && grown.has(i)) work.set(w.id, must(grown.get(i)));
      }
    }
  }

  const changes = new Map<Id, RectChange>();
  for (const w of windows) {
    const r = must(work.get(w.id));
    if (w.id === id && z !== undefined) changes.set(w.id, { ...r, z });
    else if (!sameRect(r, w.rect) || w.id === id) changes.set(w.id, { ...r });
  }
  return changes;
}

/** Slot rects for `n` windows in one cell: full, halves, thirds, quad, then a main slot plus stack. */
function cellLayout(n: number, cell: ScreenCell): Rect[] {
  if (n <= 1) return presetSlots('full', cell);
  if (n === 2) return presetSlots('halves', cell);
  if (n === 3) return presetSlots('thirds', cell);
  if (n === 4) return presetSlots('quad', cell);
  return presetSlots('mainStack', cell, 4);
}

export interface PlacementInput<Id> {
  /** The window that opened the new ones, when there is one. */
  readonly anchor: Rect | null;
  readonly windows: readonly SlotWindow<Id>[];
  readonly preferredCell: ScreenCell;
  readonly count: number;
}

export interface Placement<Id> {
  /** One rect per new window, in order. */
  readonly rects: Rect[];
  /** Existing windows that shrink because their slot was split. */
  readonly resized: Map<Id, Rect>;
}

/**
 * Places `count` new windows. With an anchor: split its slot on the longer axis, else join its
 * right or lower neighbour as a tab, else take the first empty cell to the right. Without: the first
 * empty cell from `preferredCell`. Windows that do not fit one cell continue in the next empty cell.
 */
export function planPlacement<Id>(input: PlacementInput<Id>): Placement<Id> {
  const { anchor, windows, preferredCell, count } = input;
  const rects: Rect[] = [];
  const resized = new Map<Id, Rect>();
  const taken = new Set(windows.map((w) => cellKey(cellOf(w.rect))));
  if (count <= 0) return { rects, resized };

  const nextEmpty = (from: ScreenCell): ScreenCell => {
    let cell = from;
    for (let i = 0; i < MAX_CELL_SCAN && taken.has(cellKey(cell)); i++)
      cell = { col: cell.col + 1, row: cell.row };
    return cell;
  };
  const fillCells = (n: number, from: ScreenCell): void => {
    let left = n;
    let cell = nextEmpty(from);
    while (left > 0) {
      const chunk = Math.min(MAX_PER_CELL, left);
      rects.push(...cellLayout(chunk, cell));
      taken.add(cellKey(cell));
      left -= chunk;
      cell = nextEmpty({ col: cell.col + 1, row: cell.row });
    }
  };
  const sideOf = (r: Rect): 'right' | 'bottom' => (r.width > r.height ? 'right' : 'bottom');

  if (!anchor) {
    fillCells(count, preferredCell);
    return { rects, resized };
  }

  const home = cellOf(anchor);
  const homeWindows = windows.filter((w) => cellKey(cellOf(w.rect)) === cellKey(home));
  if (canSplit(anchor, sideOf(anchor))) {
    const first = splitSlot(anchor, sideOf(anchor));
    for (const w of homeWindows) if (sameRect(w.rect, anchor)) resized.set(w.id, first.kept);
    rects.push(first.added);
    let slotCount = slotsOf(homeWindows).length + 1;
    while (rects.length < count && slotCount < MAX_SLOTS_PER_SPLIT_CELL) {
      const last = must(rects[rects.length - 1]);
      const side = sideOf(last);
      if (!canSplit(last, side)) break;
      const { kept, added } = splitSlot(last, side);
      rects[rects.length - 1] = kept;
      rects.push(added);
      slotCount++;
    }
    if (rects.length < count) fillCells(count - rects.length, home);
    return { rects, resized };
  }

  const slots = slotsOf(homeWindows).map((s) => s.rect);
  const overlap = (a: number, aLen: number, b: number, bLen: number): boolean =>
    Math.min(a + aLen, b + bLen) - Math.max(a, b) > EPS;
  const neighbour =
    slots.find(
      (s) =>
        near(s.x, anchor.x + anchor.width + SLOT_GAP) &&
        overlap(s.y, s.height, anchor.y, anchor.height),
    ) ??
    slots.find(
      (s) =>
        near(s.y, anchor.y + anchor.height + SLOT_GAP) &&
        overlap(s.x, s.width, anchor.x, anchor.width),
    );
  if (neighbour) {
    rects.push(neighbour);
    if (count > 1) fillCells(count - 1, home);
  } else fillCells(count, home);
  return { rects, resized };
}

/** The rects for `count` new windows; see `planPlacement` for the windows it resizes. */
export function placeInScreens<Id>(input: PlacementInput<Id>): Rect[] {
  return planPlacement(input).rects;
}

/**
 * Lays windows out in the cell holding their centre, by count: 1 full, 2 halves, 3 thirds, 4 quad,
 * 5 or more a main slot and a stack of four, extra windows as tabs of the last slot. Order is
 * by current position, top to bottom then left to right.
 */
export function arrangeIntoScreens<Id>(windows: readonly SlotWindow<Id>[]): Map<Id, Rect> {
  const cells = new Map<string, { cell: ScreenCell; members: SlotWindow<Id>[] }>();
  for (const w of windows) {
    const cell = cellOf(w.rect);
    const entry = cells.get(cellKey(cell));
    if (entry) entry.members.push(w);
    else cells.set(cellKey(cell), { cell, members: [w] });
  }
  const out = new Map<Id, Rect>();
  for (const { cell, members } of cells.values()) {
    const ordered = members.toSorted((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    const slots = cellLayout(Math.min(ordered.length, MAX_PER_CELL), cell);
    ordered.forEach((w, i) => out.set(w.id, must(slots[Math.min(i, slots.length - 1)])));
  }
  return out;
}
