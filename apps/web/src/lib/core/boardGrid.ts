import {
  BOARD_SLOTS_MAX,
  placeOnBoard,
  type BoardSlot,
  type BoardSlotRef,
  type Rect,
  type StallReason,
} from '@modelboard/shared';

/** Tiles per board row. */
export const BOARD_COLUMNS = 4;

/**
 * How many slots the board shows: every row up to the last filled slot, then one empty row to
 * drop into. At least one row; never more than the board holds.
 */
export const shownSlotCount = (slots: readonly Pick<BoardSlot, 'index'>[]): number => {
  const last = slots.reduce((max, s) => Math.max(max, s.index), -1);
  const rows = Math.ceil((last + 1) / BOARD_COLUMNS) + 1;
  return Math.min(BOARD_SLOTS_MAX, rows * BOARD_COLUMNS);
};

/** A task or chat being dragged over the board, from a tile or a side-nav row. */
export interface BoardDragState {
  readonly ref: BoardSlotRef;
  /** The slot under the pointer; null when it is over no slot. */
  readonly over: number | null;
}

/**
 * The board as it would be if the drag dropped now: the dragged item at the slot under the
 * pointer, the tiles from there shifted along (shared `placeOnBoard`). Unchanged while the
 * pointer is over no slot or the drop would not fit.
 */
export const draggedSlots = (
  slots: readonly BoardSlot[],
  drag: BoardDragState | null,
): readonly BoardSlot[] => {
  if (drag?.over == null) return slots;
  return placeOnBoard(slots, drag.ref, drag.over) ?? slots;
};

/** What is under a drag: a board slot, the board's grid between slots, or neither (null). */
export type DragHit = { readonly slot: number } | 'gap' | null;

/**
 * The slot a drag targets: the slot under it; in the gaps between slots the one it targeted
 * before, so the target only changes when the pointer enters another slot; off the grid, none.
 */
export const dragTarget = (hit: DragHit, previous: number | null): number | null =>
  hit === 'gap' ? previous : (hit?.slot ?? null);

/** Distance from the scroller's edge, in px, within which a drag scrolls it. */
export const EDGE_SCROLL_ZONE = 56;
/** The most a drag scrolls per frame, in px, right at the edge. */
export const EDGE_SCROLL_MAX = 18;

/**
 * How far to scroll per frame while a drag is at `y` in a scroller spanning `top`..`bottom`:
 * negative near the top, positive near the bottom, faster closer to the edge, 0 elsewhere.
 */
export const edgeScrollStep = (y: number, top: number, bottom: number): number => {
  if (bottom - top < EDGE_SCROLL_ZONE * 3) return 0;
  const speed = (depth: number) =>
    Math.ceil(EDGE_SCROLL_MAX * Math.min(1, Math.max(0, depth) / EDGE_SCROLL_ZONE));
  if (y < top + EDGE_SCROLL_ZONE) return -speed(top + EDGE_SCROLL_ZONE - y);
  if (y > bottom - EDGE_SCROLL_ZONE) return speed(y - (bottom - EDGE_SCROLL_ZONE));
  return 0;
};

/**
 * For each key in both layouts that moved, how far back it must be drawn to appear where it was
 * (the "invert" of FLIP). Keys only in `after` are new; keys that did not move are left out.
 */
export const flipOffsets = (
  before: ReadonlyMap<string, Rect>,
  after: ReadonlyMap<string, Rect>,
): Map<string, { readonly dx: number; readonly dy: number }> => {
  const offsets = new Map<string, { dx: number; dy: number }>();
  for (const [key, to] of after) {
    const from = before.get(key);
    if (!from) continue;
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) offsets.set(key, { dx, dy });
  }
  return offsets;
};

/** How a stall reason reads on a tile: "Stalled: no report". */
export const STALL_REASON_LABEL: Readonly<Record<StallReason, string>> = {
  no_report: 'no report',
  error: 'error',
  usage_limit: 'usage limit',
  permission_denied: 'permission denied',
  process_died: 'process died',
  no_output: 'no output',
};

/**
 * Whether a task began as a chat that was later made into it: its first session is older than
 * the task (sessions started for a task come after it).
 */
export const startedAsChat = (
  taskCreatedAt: string,
  sessions: readonly { readonly createdAt: string }[],
): boolean => sessions.some((s) => s.createdAt < taskCreatedAt);

/** Tile text from Markdown: marks and link targets dropped, blank lines folded. */
export const tileText = (markdown: string): string =>
  markdown
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?)/gm, '')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
