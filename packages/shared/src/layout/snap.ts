import type { Rect, Size } from '../geometry.ts';
import { GRID_SIZE, snapUp, snapValue } from './grid.ts';
import { TIDY_NEAR_GAP } from './tidy.ts';

/**
 * Screen pixels within which a moved or resized edge snaps to a neighbour's edge. Divide by the
 * zoom for world units, so snapping feels the same at every zoom.
 */
export const NEIGHBOUR_SNAP_PX = 24;
/** Only windows at most this far away on both axes count as neighbours: the gap Tidy calls near. */
export const NEIGHBOUR_RANGE = TIDY_NEAR_GAP;

export type WindowSide = 'left' | 'right' | 'top' | 'bottom';
export const WINDOW_SIDES: readonly WindowSide[] = ['left', 'right', 'top', 'bottom'];

/** A guide line from (x1, y1) to (x2, y2), in world coordinates. */
export interface SnapGuide {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface NeighbourSnap {
  readonly rect: Rect;
  /** Edges the rect lines up with and gaps it keeps to its neighbours. */
  readonly guides: readonly SnapGuide[];
}

export interface NeighbourSnapInput {
  /** The rect under the pointer; distances to neighbours' edges are measured from it. */
  readonly raw: Rect;
  /** `raw` snapped to the grid: where the window lands when no neighbour is close enough. */
  readonly onGrid: Rect;
  /** The sides being dragged: all four for a move, one or two for a resize. */
  readonly sides: readonly WindowSide[];
  /** A resize never makes the window smaller than this. */
  readonly minSize: Size;
  readonly neighbours: readonly Rect[];
  /** World units within which an edge snaps to a neighbour's. */
  readonly distance: number;
}

interface Axis {
  readonly pos: 'x' | 'y';
  readonly len: 'width' | 'height';
  readonly crossPos: 'x' | 'y';
  readonly crossLen: 'width' | 'height';
  readonly start: WindowSide;
  readonly end: WindowSide;
}
const X: Axis = {
  pos: 'x',
  len: 'width',
  crossPos: 'y',
  crossLen: 'height',
  start: 'left',
  end: 'right',
};
const Y: Axis = {
  pos: 'y',
  len: 'height',
  crossPos: 'x',
  crossLen: 'width',
  start: 'top',
  end: 'bottom',
};

const endOf = (r: Rect, axis: Axis): number => r[axis.pos] + r[axis.len];

/** How far apart two rects are along `axis`; negative when they overlap along it. */
const gapAlong = (a: Rect, b: Rect, axis: Axis): number =>
  Math.max(b[axis.pos] - endOf(a, axis), a[axis.pos] - endOf(b, axis));

const isNear = (a: Rect, b: Rect): boolean =>
  gapAlong(a, b, X) <= NEIGHBOUR_RANGE && gapAlong(a, b, Y) <= NEIGHBOUR_RANGE;

const crossAxis = (axis: Axis): Axis => (axis === X ? Y : X);

/** Side by side along `axis`, as Tidy's facing windows are: they overlap across it. */
const sideBySide = (a: Rect, b: Rect, axis: Axis): boolean => gapAlong(a, b, crossAxis(axis)) < 0;

/**
 * Where an edge may land against a neighbour along one axis: lined up with the neighbour's edge
 * on the same side, or one grid cell clear of its facing edge. The gap needs the two side by side.
 */
const targets = (n: Rect, axis: Axis, side: 'start' | 'end', facing: boolean): number[] => {
  const aligned = side === 'start' ? n[axis.pos] : endOf(n, axis);
  if (!facing) return [aligned];
  return [aligned, side === 'start' ? endOf(n, axis) + GRID_SIZE : n[axis.pos] - GRID_SIZE];
};

/** The nearest target within `distance` of `from` that `allowed` accepts. */
const nearest = (
  from: number,
  candidates: Iterable<number>,
  distance: number,
  allowed: (target: number) => boolean,
): number | null => {
  let best: number | null = null;
  let bestDistance = distance;
  for (const target of candidates) {
    const d = Math.abs(target - from);
    if (d <= bestDistance && allowed(target) && (best === null || d < bestDistance)) {
      best = target;
      bestDistance = d;
    }
  }
  return best;
};

/**
 * Snaps the dragged sides of a window to nearby windows' edges: an edge lines up with the
 * neighbour's edge on the same side (left with left, bottom with bottom), or sits one grid cell
 * clear of a side-by-side neighbour's facing edge. X and Y snap independently; along an axis
 * with no neighbour edge within `distance`, the window lands on the grid. Moving keeps the
 * size; resizing keeps the opposite edge and never undercuts the minimum size. The result is
 * on the grid when `onGrid` is, and neighbours off the grid count where they would snap to.
 */
export const snapToNeighbours = (input: NeighbourSnapInput): NeighbourSnap => {
  const { raw, onGrid, sides, minSize, distance } = input;
  const neighbours = input.neighbours.map(gridded).filter((n) => isNear(raw, n));
  const rect = { ...onGrid };
  for (const axis of [X, Y]) {
    const movesStart = sides.includes(axis.start);
    const movesEnd = sides.includes(axis.end);
    const { pos, len } = axis;
    const facing = (n: Rect) => sideBySide(raw, n, axis);
    if (movesStart && movesEnd) {
      const starts = neighbours.flatMap((n) => [
        ...targets(n, axis, 'start', facing(n)),
        ...targets(n, axis, 'end', facing(n)).map((t) => t - onGrid[len]),
      ]);
      rect[pos] = nearest(raw[pos], starts, distance, () => true) ?? onGrid[pos];
    } else if (movesStart) {
      const fixedEnd = endOf(onGrid, axis);
      const least = snapUp(minSize[len]);
      const starts = neighbours.flatMap((n) => targets(n, axis, 'start', facing(n)));
      const start = nearest(raw[pos], starts, distance, (t) => fixedEnd - t >= least);
      if (start !== null) {
        rect[pos] = start;
        rect[len] = fixedEnd - start;
      }
    } else if (movesEnd) {
      const least = snapUp(minSize[len]);
      const ends = neighbours.flatMap((n) => targets(n, axis, 'end', facing(n)));
      const end = nearest(endOf(raw, axis), ends, distance, (t) => t - onGrid[pos] >= least);
      if (end !== null) rect[len] = end - onGrid[pos];
    }
  }
  return { rect, guides: guidesFor(rect, sides, neighbours) };
};

const gridded = (r: Rect): Rect => {
  const x = snapValue(r.x);
  const y = snapValue(r.y);
  return { x, y, width: snapValue(r.x + r.width) - x, height: snapValue(r.y + r.height) - y };
};

/** A line given along and across `axis`, in world coordinates. */
const line = (axis: Axis, from: number, to: number, crossFrom: number, crossTo: number) =>
  axis === X
    ? { x1: from, y1: crossFrom, x2: to, y2: crossTo }
    : { x1: crossFrom, y1: from, x2: crossTo, y2: to };

/**
 * A line through every lined-up edge, spanning both windows, and a line across every one-cell
 * gap, halfway along where the windows face each other.
 */
const guidesFor = (
  rect: Rect,
  sides: readonly WindowSide[],
  neighbours: readonly Rect[],
): SnapGuide[] => {
  const guides: SnapGuide[] = [];
  for (const axis of [X, Y]) {
    const cross = crossAxis(axis);
    for (const n of neighbours) {
      if (!isNear(rect, n)) continue;
      const crossFrom = Math.min(rect[cross.pos], n[cross.pos]);
      const crossTo = Math.max(endOf(rect, cross), endOf(n, cross));
      const middle =
        (Math.max(rect[cross.pos], n[cross.pos]) + Math.min(endOf(rect, cross), endOf(n, cross))) /
        2;
      const facing = sideBySide(rect, n, axis);
      if (sides.includes(axis.start)) {
        const at = rect[axis.pos];
        if (at === n[axis.pos]) guides.push(line(axis, at, at, crossFrom, crossTo));
        if (facing && at === endOf(n, axis) + GRID_SIZE) {
          guides.push(line(axis, endOf(n, axis), at, middle, middle));
        }
      }
      if (sides.includes(axis.end)) {
        const at = endOf(rect, axis);
        if (at === endOf(n, axis)) guides.push(line(axis, at, at, crossFrom, crossTo));
        if (facing && at === n[axis.pos] - GRID_SIZE) {
          guides.push(line(axis, at, n[axis.pos], middle, middle));
        }
      }
    }
  }
  return guides;
};
