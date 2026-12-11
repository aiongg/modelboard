import { GRID_SIZE, snapToGrid, type Point, type Rect, type Size } from '@modelboard/shared';

/** Which edges a resize handle moves: one side, or a corner. */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

const moves = (edge: ResizeEdge, side: 'n' | 's' | 'e' | 'w'): boolean => edge.includes(side);
const snap = (value: number, grid: number): number => Math.round(value / grid) * grid || 0;
/** A minimum size rounded up to whole grid cells, so a snapped window never undercuts it. */
const minOnGrid = (min: number, grid: number): number => Math.ceil(min / grid) * grid;

/**
 * The rect while dragging `edge` by `delta` world units from `start`. Sizes never drop below
 * `min`; the opposite edge stays put.
 */
export const resizeRect = (start: Rect, edge: ResizeEdge, delta: Point, min: Size): Rect => {
  let { x, y, width, height } = start;
  if (moves(edge, 'e')) width = Math.max(min.width, start.width + delta.x);
  if (moves(edge, 'w')) {
    width = Math.max(min.width, start.width - delta.x);
    x = start.x + start.width - width;
  }
  if (moves(edge, 's')) height = Math.max(min.height, start.height + delta.y);
  if (moves(edge, 'n')) {
    height = Math.max(min.height, start.height - delta.y);
    y = start.y + start.height - height;
  }
  return { x, y, width, height };
};

/**
 * Snaps every edge of a resized rect to the grid. When that would undercut the minimum size,
 * the edge being dragged gives way, so the opposite edge never moves.
 */
export const snapResizedRect = (
  rect: Rect,
  edge: ResizeEdge,
  min: Size,
  grid: number = GRID_SIZE,
): Rect => {
  let left = snap(rect.x, grid);
  let right = snap(rect.x + rect.width, grid);
  let top = snap(rect.y, grid);
  let bottom = snap(rect.y + rect.height, grid);
  const minWidth = minOnGrid(min.width, grid);
  const minHeight = minOnGrid(min.height, grid);
  if (right - left < minWidth) {
    if (moves(edge, 'w')) left = right - minWidth;
    else right = left + minWidth;
  }
  if (bottom - top < minHeight) {
    if (moves(edge, 'n')) top = bottom - minHeight;
    else bottom = top + minHeight;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
};

/** Snaps a moved rect's position and size to the grid, keeping at least `min`. */
export const snapMovedRect = (rect: Rect, min: Size, grid: number = GRID_SIZE): Rect => {
  const snapped = snapToGrid(rect, grid);
  return {
    ...snapped,
    width: Math.max(snapped.width, minOnGrid(min.width, grid)),
    height: Math.max(snapped.height, minOnGrid(min.height, grid)),
  };
};

/** A rect of `size` centred on `centre`, snapped to the grid. */
export const centredRect = (centre: Point, size: Size, grid: number = GRID_SIZE): Rect =>
  snapToGrid({ x: centre.x - size.width / 2, y: centre.y - size.height / 2, ...size }, grid);
