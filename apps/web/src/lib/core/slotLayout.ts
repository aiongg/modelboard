// What the slot UI on large screens shows and does: drop targets, holes, tabs, dividers, presets.
// The slot rules themselves are in `@modelboard/shared` (`layout/slots.ts`, `layout/slotflow.ts`).
import {
  canSplit,
  cellAt,
  cellContentRect,
  cellKey,
  cellOf,
  cellRect,
  dividersOf,
  dropZone,
  fillHole,
  GRID_SIZE,
  MIN_SLOT_HEIGHT,
  MIN_SLOT_WIDTH,
  moveDivider,
  moveWindowTo,
  presetSlots,
  SLOT_GAP,
  slotsOf,
  splitSlot,
  type Divider,
  type DropTarget,
  type Point,
  type Rect,
  type RectChange,
  type ScreenCell,
  type ScreenPreset,
  type Slot,
  type SlotWindow,
} from '@modelboard/shared';

/** Slop for rects that should meet exactly; absorbs float rounding. */
const EPS = 0.5;

/** A key for a rect, e.g. to key a list of slots. */
export const rectKey = (r: Rect): string =>
  [r.x, r.y, r.width, r.height].map((v) => String(v)).join(',');

const right = (r: Rect): number => r.x + r.width;
const bottom = (r: Rect): number => r.y + r.height;

const contains = (r: Rect, p: Point): boolean =>
  p.x >= r.x && p.x <= right(r) && p.y >= r.y && p.y <= bottom(r);

/** The rects' insides overlap. */
const overlaps = (a: Rect, b: Rect): boolean =>
  Math.min(right(a), right(b)) - Math.max(a.x, b.x) > EPS &&
  Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > EPS;

const grow = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
});

/** The largest rect in `content`, at least a minimum slot, that keeps `SLOT_GAP` from every block. */
function largestEmpty(content: Rect, blocks: readonly Rect[]): Rect | null {
  const lefts = [content.x, ...blocks.map((b) => right(b) + SLOT_GAP)];
  const rights = [right(content), ...blocks.map((b) => b.x - SLOT_GAP)];
  const tops = [content.y, ...blocks.map((b) => bottom(b) + SLOT_GAP)];
  const bottoms = [bottom(content), ...blocks.map((b) => b.y - SLOT_GAP)];
  const inside = (v: number, lo: number, hi: number) => v >= lo - EPS && v <= hi + EPS;
  const xs = (vs: number[]) => vs.filter((v) => inside(v, content.x, right(content)));
  const ys = (vs: number[]) => vs.filter((v) => inside(v, content.y, bottom(content)));
  const guarded = blocks.map((b) => grow(b, SLOT_GAP - EPS));
  let best: Rect | null = null;
  let bestArea = 0;
  for (const l of xs(lefts))
    for (const r of xs(rights)) {
      if (r - l < MIN_SLOT_WIDTH - EPS) continue;
      const column = guarded.filter((b) => Math.min(r, right(b)) - Math.max(l, b.x) > EPS);
      for (const t of ys(tops))
        for (const b of ys(bottoms)) {
          const area = (r - l) * (b - t);
          if (b - t < MIN_SLOT_HEIGHT - EPS || area <= bestArea) continue;
          const rect = { x: l, y: t, width: r - l, height: b - t };
          if (column.some((g) => overlaps(g, rect))) continue;
          best = rect;
          bestArea = area;
        }
    }
  return best;
}

/**
 * The empty areas of a cell's content rect, largest first: disjoint rects of at least a minimum
 * slot, `SLOT_GAP` apart from the obstacles (the windows there) and from each other.
 */
export function holesIn(content: Rect, obstacles: readonly Rect[]): Rect[] {
  const blocks = obstacles.filter((o) => overlaps(o, content));
  const holes: Rect[] = [];
  for (;;) {
    const hole = largestEmpty(content, [...blocks, ...holes]);
    if (!hole) return holes;
    holes.push(hole);
  }
}

/** A cell's holes given the board's windows: those overlapping its content rect are obstacles. */
export const cellHoles = (cell: ScreenCell, windows: readonly SlotWindow<unknown>[]): Rect[] =>
  holesIn(
    cellContentRect(cell),
    windows.map((w) => w.rect),
  );

/** What a drop does to the area under the pointer: split a slot, join it as a tab, or fill it. */
export type SlotDropAction = 'split' | 'tab' | 'fill';

export interface SlotDrop<Id> {
  readonly target: DropTarget;
  /** The slot, hole or empty cell under the pointer. */
  readonly area: Rect;
  /** Where the moved window lands. */
  readonly landing: Rect;
  readonly action: SlotDropAction;
  /** Every window the drop moves or resizes (`moveWindowTo`). */
  readonly changes: Map<Id, RectChange>;
}

/**
 * The drop of window `id` at world `point`: over another window, that window's slot (its edge
 * bands split it where `canSplit` allows, its centre joins it as a tab); over an empty cell, the
 * whole cell; over an empty area of a cell, that hole. Null when the drop would change nothing.
 * `holes` caches each cell's holes for the length of one drag.
 */
export function slotDropAt<Id>(
  windows: readonly SlotWindow<Id>[],
  id: Id,
  point: Point,
  holes = new Map<string, Rect[]>(),
): SlotDrop<Id> | null {
  const others = windows.filter((w) => w.id !== id);
  let over: SlotWindow<Id> | null = null;
  for (const w of others) if (contains(w.rect, point) && (!over || w.z > over.z)) over = w;

  let target: DropTarget;
  let area: Rect;
  let landing: Rect;
  let action: SlotDropAction;
  if (over) {
    area = over.rect;
    let zone = dropZone(area, point);
    if (zone !== 'centre' && !canSplit(area, zone)) zone = 'centre';
    target = { kind: 'slot', slotRect: area, zone };
    landing = zone === 'centre' ? area : splitSlot(area, zone).added;
    action = zone === 'centre' ? 'tab' : 'split';
  } else {
    const cell = cellAt(point);
    if (!contains(cellRect(cell), point)) return null;
    const content = cellContentRect(cell);
    const key = cellKey(cell);
    const empty =
      !others.some((w) => cellKey(cellOf(w.rect)) === key) &&
      !others.some((w) => overlaps(w.rect, content));
    if (empty) {
      target = { kind: 'cell', cell };
      area = landing = content;
    } else {
      let cellHolesList = holes.get(key);
      if (!cellHolesList) {
        cellHolesList = cellHoles(cell, others);
        holes.set(key, cellHolesList);
      }
      const hole = cellHolesList.find((h) => contains(h, point));
      if (!hole) return null;
      target = { kind: 'hole', rect: hole };
      area = landing = hole;
    }
    action = 'fill';
  }
  const changes = moveWindowTo(windows, id, target);
  return changes.size === 0 ? null : { target, area, landing, action, changes };
}

/**
 * The neighbours that grow into the slot window `id` leaves when it closes (`fillHole`); empty
 * when it shares its slot with tabs or no side fits.
 */
export function closeFill<Id>(windows: readonly SlotWindow<Id>[], id: Id): Map<Id, Rect> {
  const out = new Map<Id, Rect>();
  const closing = windows.find((w) => w.id === id);
  if (!closing) return out;
  const rest = windows.filter((w) => w.id !== id);
  const key = cellKey(cellOf(closing.rect));
  if (rest.some((w) => sameRect(w.rect, closing.rect))) return out;
  const slots = slotsOf(rest.filter((w) => cellKey(cellOf(w.rect)) === key));
  const grown = fillHole(
    closing.rect,
    slots.map((s) => s.rect),
  );
  if (!grown) return out;
  for (const [i, rect] of grown) for (const slotId of slots[i]?.ids ?? []) out.set(slotId, rect);
  return out;
}

const sameRect = (a: Rect, b: Rect): boolean =>
  Math.abs(a.x - b.x) <= EPS &&
  Math.abs(a.y - b.y) <= EPS &&
  Math.abs(a.width - b.width) <= EPS &&
  Math.abs(a.height - b.height) <= EPS;

// ---- Tabs ------------------------------------------------------------------------------------

export interface TabWindow<Id> extends SlotWindow<Id> {
  /** When the window was created: tabs keep this order, so raising one does not reorder them. */
  readonly created: string;
}

export interface TabGroup<Id> {
  readonly rect: Rect;
  /** In tab order. */
  readonly ids: Id[];
  /** The tab in front: the highest z. */
  readonly active: Id;
}

/** The slots that hold more than one window. */
export function tabGroups<Id>(windows: readonly TabWindow<Id>[]): TabGroup<Id>[] {
  const created = new Map(windows.map((w) => [w.id, w.created]));
  return slotsOf(windows)
    .filter((s) => s.ids.length > 1)
    .map((s) => ({
      rect: s.rect,
      ids: s.ids.toSorted((a, b) => {
        const byTime = (created.get(a) ?? '').localeCompare(created.get(b) ?? '');
        return byTime !== 0 ? byTime : String(a).localeCompare(String(b));
      }),
      active: s.ids[s.ids.length - 1] as Id,
    }));
}

/** Height of a slot's tab strip in CSS pixels, before the UI scale. */
export const TAB_STRIP_PX = 32;

/** A tabbed window's rect below its slot's tab strip, `strip` world units high. */
export const belowTabStrip = (rect: Rect, strip: number): Rect => ({
  ...rect,
  y: rect.y + strip,
  height: rect.height - strip,
});

// ---- Presets ---------------------------------------------------------------------------------

export const SCREEN_PRESETS: readonly ScreenPreset[] = [
  'full',
  'halves',
  'thirds',
  'twoThirdsLeft',
  'twoThirdsRight',
  'quad',
  'mainStack',
];

export const PRESET_LABELS: Readonly<Record<ScreenPreset, string>> = {
  full: 'One window',
  halves: 'Halves',
  thirds: 'Thirds',
  twoThirdsLeft: 'Two thirds left',
  twoThirdsRight: 'Two thirds right',
  quad: 'Quarters',
  mainStack: 'Main and stack',
};

/** The slots of a cell's windows in reading order: top to bottom, then left to right. */
const readingOrder = <Id>(slots: readonly Slot<Id>[]): Slot<Id>[] =>
  slots.toSorted((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

const inCell = <Id>(windows: readonly SlotWindow<Id>[], cell: ScreenCell): SlotWindow<Id>[] =>
  windows.filter((w) => cellKey(cellOf(w.rect)) === cellKey(cell));

/**
 * Lays the cell's windows out in `preset`, in reading order (tabs of a slot back to front), one
 * per slot; windows beyond the last slot become its tabs. The stack of `mainStack` holds the
 * windows beside the main one, up to four.
 */
export function presetLayout<Id>(
  windows: readonly SlotWindow<Id>[],
  cell: ScreenCell,
  preset: ScreenPreset,
): Map<Id, Rect> {
  const ids = readingOrder(slotsOf(inCell(windows, cell))).flatMap((s) => s.ids);
  const slots = presetSlots(preset, cell, Math.min(4, Math.max(1, ids.length - 1)));
  const out = new Map<Id, Rect>();
  ids.forEach((id, i) => {
    const rect = slots[Math.min(i, slots.length - 1)];
    if (rect) out.set(id, rect);
  });
  return out;
}

/** A preset's slots in a unit-sized cell, for its icon: fractions of the cell's width and height. */
export function presetIcon(preset: ScreenPreset): Rect[] {
  const cell = { col: 0, row: 0 };
  const box = cellRect(cell);
  return presetSlots(preset, cell).map((r) => ({
    x: (r.x - box.x) / box.width,
    y: (r.y - box.y) / box.height,
    width: r.width / box.width,
    height: r.height / box.height,
  }));
}

// ---- Dividers --------------------------------------------------------------------------------

export interface CellSlots<Id> {
  readonly cell: ScreenCell;
  readonly slots: Slot<Id>[];
  readonly dividers: Divider[];
}

/** The slots of a cell's windows and the dividers between them. */
export function cellSlots<Id>(windows: readonly SlotWindow<Id>[], cell: ScreenCell): CellSlots<Id> {
  const slots = slotsOf(inCell(windows, cell));
  return { cell, slots, dividers: dividersOf(slots.map((s) => s.rect)) };
}

/** Every window's rect with `divider` moved to `position` (`moveDivider`). */
export function dividerLayout<Id>(
  { cell, slots }: CellSlots<Id>,
  divider: Divider,
  position: number,
): Map<Id, Rect> {
  const rects = moveDivider(
    slots.map((s) => s.rect),
    divider,
    position,
    cell,
  );
  const out = new Map<Id, Rect>();
  slots.forEach((s, i) => {
    const rect = rects[i];
    if (rect) for (const id of s.ids) out.set(id, rect);
  });
  return out;
}

/** The sizes either side of a divider in grid dots, along the axis it moves on: "40 | 39". */
export function dividerLabel(slots: readonly Rect[], divider: Divider): string {
  const span = (i: number | undefined) => {
    const r = i === undefined ? undefined : slots[i];
    if (!r) return '?';
    return String(Math.round((divider.axis === 'vertical' ? r.width : r.height) / GRID_SIZE));
  };
  return `${span(divider.before[0])} | ${span(divider.after[0])}`;
}

// ---- Dragging past the canvas edge -----------------------------------------------------------

/** Screen pixels from the canvas edge within which a drag points at the neighbouring cell. */
export const EDGE_BAND_PX = 32;

/** The neighbouring cell a drag at canvas point `point` points at, or null away from the edges. */
export function edgeStep(point: Point, canvas: { width: number; height: number }): Point | null {
  const cols = point.x < EDGE_BAND_PX ? -1 : point.x > canvas.width - EDGE_BAND_PX ? 1 : 0;
  const rows = point.y < EDGE_BAND_PX ? -1 : point.y > canvas.height - EDGE_BAND_PX ? 1 : 0;
  return cols === 0 && rows === 0 ? null : { x: cols, y: rows };
}
