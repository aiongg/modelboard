import type { Viewport } from './viewport.ts';

/** Dots are never closer than this on screen… */
export const MIN_DOT_SPACING = 12;
/** …and the fine layer reaches full strength at this spacing; the coarse layer is twice as far. */
const FULL_DOT_SPACING = MIN_DOT_SPACING * 2;
const BASE_WORLD_SPACING = 24;

/**
 * Two dot layers drawn as CSS backgrounds. The coarse layer (every other fine dot) is always
 * fully visible; the fine layer fades in as it spreads out. Crossing a power of two swaps the
 * layers with no visible jump, so on-screen spacing stays between 12px and 48px at any zoom.
 */
export interface DotGrid {
  /** On-screen distance between fine dots, in [12, 24). */
  readonly fineSpacing: number;
  /** On-screen distance between coarse dots, in [24, 48). */
  readonly coarseSpacing: number;
  /** Fine-layer opacity in [0, 1]. */
  readonly fineOpacity: number;
  /** Background offsets that put a dot exactly on the world origin. */
  readonly fineOffset: { readonly x: number; readonly y: number };
  readonly coarseOffset: { readonly x: number; readonly y: number };
}

const mod = (value: number, divisor: number): number => ((value % divisor) + divisor) % divisor;

export const dotGrid = (viewport: Viewport): DotGrid => {
  let spacing = BASE_WORLD_SPACING * viewport.zoom;
  while (spacing < MIN_DOT_SPACING) spacing *= 2;
  while (spacing >= FULL_DOT_SPACING) spacing /= 2;

  const coarseSpacing = spacing * 2;
  // Each tile draws its dot in the tile centre, so shift by half a tile.
  const offset = (tile: number) => ({
    x: mod(viewport.x - tile / 2, tile),
    y: mod(viewport.y - tile / 2, tile),
  });

  return {
    fineSpacing: spacing,
    coarseSpacing,
    fineOpacity: (spacing - MIN_DOT_SPACING) / (FULL_DOT_SPACING - MIN_DOT_SPACING),
    fineOffset: offset(spacing),
    coarseOffset: offset(coarseSpacing),
  };
};
