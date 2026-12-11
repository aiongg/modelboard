import {
  GRID_SIZE,
  NEIGHBOUR_SNAP_PX,
  snapToGrid,
  snapToNeighbours,
  snapUp,
  snapValue as snap,
  WINDOW_SIDES,
  type NeighbourSnap,
  type Point,
  type Rect,
  type Size,
  type WindowSide,
} from '@modelboard/shared';

/** Which edges a resize handle moves: one side, or a corner. */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

const moves = (edge: ResizeEdge, side: 'n' | 's' | 'e' | 'w'): boolean => edge.includes(side);
/** A minimum size rounded up to whole grid cells, so a snapped window never undercuts it. */
const minOnGrid = snapUp;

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

const SIDES = { n: 'top', s: 'bottom', e: 'right', w: 'left' } as const satisfies Record<
  string,
  WindowSide
>;
const COMPASS = ['n', 's', 'e', 'w'] as const;

/** Where a window lands when released: on the grid, and against nearby windows within reach. */
export interface Landing {
  /** Every other window on the board; snapping picks the nearby ones. */
  readonly neighbours: readonly Rect[];
  /** Current board zoom: the snap distance is the same on screen at every zoom. */
  readonly zoom: number;
}

const snapDistance = (zoom: number): number => NEIGHBOUR_SNAP_PX / zoom;

/** Where a moved window lands, and the guides that show why. */
export const landMove = (rect: Rect, min: Size, { neighbours, zoom }: Landing): NeighbourSnap =>
  snapToNeighbours({
    raw: rect,
    onGrid: snapMovedRect(rect, min),
    sides: WINDOW_SIDES,
    minSize: min,
    neighbours,
    distance: snapDistance(zoom),
  });

/** Where a resized window lands, and the guides that show why; only `edge` snaps to neighbours. */
export const landResize = (
  rect: Rect,
  edge: ResizeEdge,
  min: Size,
  { neighbours, zoom }: Landing,
): NeighbourSnap =>
  snapToNeighbours({
    raw: rect,
    onGrid: snapResizedRect(rect, edge, min),
    sides: COMPASS.filter((side) => moves(edge, side)).map((side) => SIDES[side]),
    minSize: min,
    neighbours,
    distance: snapDistance(zoom),
  });

/** A world size in whole grid dots; a window snapped to an off-grid neighbour rounds. */
export const sizeInDots = (size: Size, grid: number = GRID_SIZE): Size => ({
  width: Math.round(size.width / grid),
  height: Math.round(size.height / grid),
});

/** A size in grid dots as the user reads it: width × height. */
export const dotsLabel = (dots: Size): string => `${String(dots.width)} × ${String(dots.height)}`;
