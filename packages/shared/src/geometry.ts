export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Rect = Point & Size;

/** World units between grid dots; board items move and resize in these steps. */
export const GRID_SIZE = 24;

/** `|| 0` turns -0 into 0 so snapped values compare and serialise cleanly. */
const snap = (value: number, grid: number): number => Math.round(value / grid) * grid || 0;

/** Rounds position and size to the nearest grid line; sizes never drop below one cell. */
export const snapToGrid = (rect: Rect, grid: number = GRID_SIZE): Rect => ({
  x: snap(rect.x, grid),
  y: snap(rect.y, grid),
  width: Math.max(grid, snap(rect.width, grid)),
  height: Math.max(grid, snap(rect.height, grid)),
});

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
