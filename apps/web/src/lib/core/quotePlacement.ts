export interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface QuotePlacement {
  /** The selection's line boxes, in reading order. */
  readonly rects: readonly Box[];
  /** The whole selection's box. */
  readonly bounds: Box;
  /** The visible area's top, and the bottom the button stays above (the composer's top). */
  readonly top: number;
  readonly floor: number;
  readonly gap: number;
  readonly height: number;
  readonly edge: number;
  /** The button's left and right edges. */
  readonly left: number;
  readonly right: number;
}

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * The top of the Quote button: under the selection's last line when that fits above the floor,
 * else above the selection, else at the edge of the visible area that covers the least text.
 */
export const quoteButtonTop = (p: QuotePlacement): number => {
  const last = p.rects.at(-1) ?? p.bounds;
  const below = last.bottom + p.gap;
  if (below + p.height <= p.floor - p.edge) return below;
  const above = p.bounds.top - p.gap - p.height;
  if (above >= p.top + p.edge) return above;
  const atFloor = p.floor - p.height - p.edge;
  const atTop = p.top + p.edge;
  const covered = (top: number): number => {
    const button = { top, bottom: top + p.height, left: p.left, right: p.right };
    const boxes = p.rects.length > 0 ? p.rects : [p.bounds];
    return boxes.reduce((sum, rect) => sum + overlap(button, rect), 0);
  };
  return covered(atFloor) <= covered(atTop) ? atFloor : atTop;
};
