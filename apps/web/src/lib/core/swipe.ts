/** Screen pixels a swipe must travel sideways to count. */
export const SWIPE_MIN_PX = 64;
/** A swipe slower than this is a drag or a read, not a swipe. */
export const SWIPE_MAX_MS = 700;

/** Where a sideways swipe leads: `next` for a swipe to the left, as pages turn. */
export type SwipeStep = 'next' | 'previous';

/**
 * The step a finger's movement asks for: far enough sideways, at least twice as far sideways as
 * up or down (so scrolling the chat never counts), and quick. Null otherwise.
 */
export const swipeStep = (dx: number, dy: number, ms: number): SwipeStep | null => {
  if (ms > SWIPE_MAX_MS || Math.abs(dx) < SWIPE_MIN_PX) return null;
  if (Math.abs(dx) < Math.abs(dy) * 2) return null;
  return dx < 0 ? 'next' : 'previous';
};
