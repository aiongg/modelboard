import type { Rect, Size } from '../geometry.ts';
import { GRID_SIZE, snapUp, snapValue } from './grid.ts';

/** Facing neighbours at most this far apart are near: Tidy sets their gap to one cell. */
export const TIDY_NEAR_GAP = 4 * GRID_SIZE;
/** Left (or top) edges at most this far apart line up. */
export const TIDY_ALIGN_DISTANCE = 2 * GRID_SIZE;
/** Near neighbours whose widths (or heights) differ by at most this share of the larger, or one cell, get the same size. */
export const TIDY_SIMILAR_SIZE = 0.12;
/** Tidy repeats its steps until nothing changes; layouts settle in a few passes. */
const MAX_PASSES = 200;

export interface TidyWindow<Id> {
  readonly id: Id;
  readonly rect: Rect;
  readonly minSize: Size;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Axis {
  readonly pos: 'x' | 'y';
  readonly len: 'width' | 'height';
  readonly crossPos: 'x' | 'y';
  readonly crossLen: 'width' | 'height';
  /** Two windows that overlap equally both ways are pushed apart along X. */
  readonly winsTie: boolean;
}
const X: Axis = { pos: 'x', len: 'width', crossPos: 'y', crossLen: 'height', winsTie: true };
const Y: Axis = { pos: 'y', len: 'height', crossPos: 'x', crossLen: 'width', winsTie: false };

const overlap = (a: Box, b: Box, pos: 'x' | 'y', len: 'width' | 'height'): number =>
  Math.min(a[pos] + a[len], b[pos] + b[len]) - Math.max(a[pos], b[pos]);

const end = (b: Box, axis: Axis): number => b[axis.pos] + b[axis.len];

/**
 * Whether Tidy keeps `a` and `b` apart along `axis`: they are side by side along it, or they
 * overlap and moving along it is the shorter way to separate them.
 */
const facing = (a: Box, b: Box, axis: Axis): boolean => {
  const cross = overlap(a, b, axis.crossPos, axis.crossLen);
  if (cross <= 0) return false;
  const main = overlap(a, b, axis.pos, axis.len);
  if (main <= 0) return true;
  return axis.winsTie ? main <= cross : main < cross;
};

/** The gap between two facing windows along `axis`; negative when they overlap. */
const gapBetween = (a: Box, b: Box, axis: Axis): number =>
  Math.max(b[axis.pos] - end(a, axis), a[axis.pos] - end(b, axis));

/**
 * Cleans up windows in place: near-aligned left and top edges line up, near neighbours of
 * similar size get the same size, gaps between near neighbours become one grid cell, and
 * overlapping windows move apart. Windows keep their order and stay roughly where they were;
 * groups farther apart than `TIDY_NEAR_GAP` keep their distance. Every rect in the result is on
 * the grid and at least its minimum size, and no two overlap. Tidying the result changes nothing.
 */
export const tidyLayout = <Id>(windows: readonly TidyWindow<Id>[]): Map<Id, Rect> => {
  const boxes: Box[] = windows.map(({ rect, minSize }) => ({
    x: snapValue(rect.x),
    y: snapValue(rect.y),
    width: Math.max(snapValue(rect.width), snapUp(minSize.width), GRID_SIZE),
    height: Math.max(snapValue(rect.height), snapUp(minSize.height), GRID_SIZE),
  }));
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = JSON.stringify(boxes);
    equaliseSizes(boxes, 'width');
    equaliseSizes(boxes, 'height');
    spaceAlong(boxes, X);
    spaceAlong(boxes, Y);
    if (JSON.stringify(boxes) === before) break;
  }
  return new Map(windows.map((w, i) => [w.id, { ...(boxes[i] ?? w.rect) }]));
};

const similar = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.max(GRID_SIZE, TIDY_SIMILAR_SIZE * Math.max(a, b));

const near = (a: Box, b: Box): boolean =>
  [X, Y].some((axis) => facing(a, b, axis) && gapBetween(a, b, axis) <= TIDY_NEAR_GAP);

/**
 * Near neighbours with similar sizes take the largest of them. Chains of similar sizes are cut
 * where the spread would grow past what counts as similar, so clearly different sizes stay.
 */
const equaliseSizes = (boxes: Box[], len: 'width' | 'height'): void => {
  const parent = new Map<Box, Box>(boxes.map((b) => [b, b]));
  const root = (box: Box): Box => {
    let current = box;
    for (let up = parent.get(current); up && up !== current; up = parent.get(current)) current = up;
    parent.set(box, current);
    return current;
  };
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      if (similar(a[len], b[len]) && near(a, b)) parent.set(root(a), root(b));
    }
  }
  const groups = new Map<Box, Box[]>();
  for (const box of boxes) {
    const r = root(box);
    groups.set(r, [...(groups.get(r) ?? []), box]);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => b[len] - a[len]);
    let largest: number | null = null;
    for (const box of group) {
      if (largest === null || !similar(largest, box[len])) largest = box[len];
      box[len] = largest;
    }
  }
};

interface Placing {
  readonly box: Box;
  /** The box as it was before this step. */
  readonly was: Box;
  /** Facing windows that come before this one along the axis. */
  readonly before: Placing[];
}

/**
 * Places every window along `axis`, in order. A window near a facing window before it sits one
 * cell after the farthest of those. Any other window keeps its distance from the windows
 * before it: it moves along when they grow into it, and otherwise lines its start up with
 * nearby starts as long as it stays more than `TIDY_NEAR_GAP` clear.
 */
const spaceAlong = (boxes: Box[], axis: Axis): void => {
  const { pos } = axis;
  const centre = (b: Box): number => b[pos] + b[axis.len] / 2;
  const order: Placing[] = boxes
    .map((box, index) => ({ box, index, was: { ...box }, before: [] }))
    .sort(
      (a, b) =>
        centre(a.was) - centre(b.was) ||
        a.was[axis.crossPos] - b.was[axis.crossPos] ||
        a.index - b.index,
    );
  for (const [i, earlier] of order.entries()) {
    for (const later of order.slice(i + 1)) {
      if (facing(earlier.was, later.was, axis)) later.before.push(earlier);
    }
  }

  // Starts within TIDY_ALIGN_DISTANCE of the smallest one in their run line up with it.
  const alignTo = new Map<number, number>();
  let runStart = -Infinity;
  for (const start of [...new Set(order.map((p) => p.was[pos]))].sort((a, b) => a - b)) {
    if (start - runStart > TIDY_ALIGN_DISTANCE) runStart = start;
    alignTo.set(start, runStart);
  }

  for (const { box, was, before } of order) {
    if (before.some((p) => gapBetween(p.was, was, axis) <= TIDY_NEAR_GAP)) {
      box[pos] = Math.max(...before.map((p) => end(p.box, axis) + GRID_SIZE));
      continue;
    }
    const push = Math.max(0, ...before.map((p) => end(p.box, axis) - end(p.was, axis)));
    if (push > 0) {
      box[pos] = was[pos] + push;
      continue;
    }
    const lowest = Math.max(
      -Infinity,
      ...before.map((p) => end(p.box, axis) + TIDY_NEAR_GAP + GRID_SIZE),
    );
    const target = alignTo.get(was[pos]) ?? was[pos];
    box[pos] = target >= lowest ? target : was[pos];
  }
};
