import type { Rect } from '../geometry.ts';

/** Rects closer than this are treated as equal; absorbs float rounding. */
export const EPS = 0.5;

export const near = (a: number, b: number): boolean => Math.abs(a - b) <= EPS;

export const sameRect = (a: Rect, b: Rect): boolean =>
  near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height);

/** The value, for lookups that the caller has just shown to succeed. */
export function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}
