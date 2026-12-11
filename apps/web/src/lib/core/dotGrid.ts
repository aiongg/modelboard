import { GRID_SIZE } from '@modelboard/shared';
import type { Viewport } from './viewport.ts';

/** Dots are never closer than this on screen… */
export const MIN_DOT_SPACING = 12;
/** …and the fine layer reaches full strength at twice that. */
const FULL_DOT_SPACING = MIN_DOT_SPACING * 2;

/**
 * Two dot layers drawn as CSS backgrounds. Every dot sits on a world multiple of `GRID_SIZE`,
 * so items snapped to the grid line up with dots at any zoom. Zoomed out, the fine layer is
 * every `GRID_SIZE · 2^k` world units (the smallest k that keeps dots at least 12px apart) and
 * fades in as it spreads out; the coarse layer, every other fine dot, is always fully visible.
 */
export interface DotGrid {
  /** On-screen distance between fine dots, at least 12px. */
  readonly fineSpacing: number;
  /** On-screen distance between coarse dots. */
  readonly coarseSpacing: number;
  /** Fine-layer opacity in [0, 1]. */
  readonly fineOpacity: number;
  /** Background offsets that put a dot exactly on the world origin. */
  readonly fineOffset: { readonly x: number; readonly y: number };
  readonly coarseOffset: { readonly x: number; readonly y: number };
}

const mod = (value: number, divisor: number): number => ((value % divisor) + divisor) % divisor;

export const dotGrid = (viewport: Viewport): DotGrid => {
  let worldSpacing = GRID_SIZE;
  while (worldSpacing * viewport.zoom < MIN_DOT_SPACING) worldSpacing *= 2;
  const spacing = worldSpacing * viewport.zoom;
  const coarseSpacing = spacing * 2;
  // Each tile draws its dot in the tile centre, so shift by half a tile.
  const offset = (tile: number) => ({
    x: mod(viewport.x - tile / 2, tile),
    y: mod(viewport.y - tile / 2, tile),
  });

  return {
    fineSpacing: spacing,
    coarseSpacing,
    fineOpacity: Math.min(1, (spacing - MIN_DOT_SPACING) / (FULL_DOT_SPACING - MIN_DOT_SPACING)),
    fineOffset: offset(spacing),
    coarseOffset: offset(coarseSpacing),
  };
};
