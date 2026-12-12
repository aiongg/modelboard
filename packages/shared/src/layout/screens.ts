import type { Point, Rect } from '../geometry.ts';

/**
 * Large screens lay the board out as a grid of screens: cells of one fixed world size, each
 * shown alone at the Work level, fitted to the viewport. Windows tile the cells in slots.
 */
export const SCREEN_WIDTH = 1920;
export const SCREEN_HEIGHT = 1200;
/** World units between neighbouring cells. */
export const SCREEN_GAP = 96;
/** World units between a cell's edge and its slots, and between neighbouring slots. */
export const SLOT_GAP = 12;

/** A cell's column and row; both may be negative. */
export interface ScreenCell {
  readonly col: number;
  readonly row: number;
}

export const sameCell = (a: ScreenCell, b: ScreenCell): boolean =>
  a.col === b.col && a.row === b.row;

export const cellKey = (cell: ScreenCell): string => `${cell.col},${cell.row}`;

/** The world rect of a cell, gap excluded. */
export const cellRect = (cell: ScreenCell): Rect => ({
  x: cell.col * (SCREEN_WIDTH + SCREEN_GAP),
  y: cell.row * (SCREEN_HEIGHT + SCREEN_GAP),
  width: SCREEN_WIDTH,
  height: SCREEN_HEIGHT,
});

/** The rect inside a cell that its slots tile. */
export const cellContentRect = (cell: ScreenCell): Rect => {
  const r = cellRect(cell);
  return {
    x: r.x + SLOT_GAP,
    y: r.y + SLOT_GAP,
    width: r.width - 2 * SLOT_GAP,
    height: r.height - 2 * SLOT_GAP,
  };
};

/** The cell whose rect or trailing gap holds `point`. */
export const cellAt = (point: Point): ScreenCell => ({
  col: Math.floor(point.x / (SCREEN_WIDTH + SCREEN_GAP)),
  row: Math.floor(point.y / (SCREEN_HEIGHT + SCREEN_GAP)),
});

/** The cell a window belongs to: the one holding its centre. */
export const cellOf = (rect: Rect): ScreenCell =>
  cellAt({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
