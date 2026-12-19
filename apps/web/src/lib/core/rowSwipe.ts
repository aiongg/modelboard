/** Share of the row's width a swipe must travel to act; less snaps back. */
export const ROW_SWIPE_SHARE = 0.35;
/** Sideways travel that makes a touch a swipe. */
export const ROW_SWIPE_LOCK_PX = 10;
/** Up or down travel, more than sideways, that makes a touch a scroll. */
export const ROW_SWIPE_SCROLL_PX = 8;
/** Touches starting this close to the screen's side edges belong to the system's back gesture. */
export const ROW_SWIPE_EDGE_PX = 16;
/** A finger held this long without moving opens the row's menu; moving then drags the row. */
export const ROW_HOLD_MS = 500;

/** What a finger on a nav row is doing, as far as the swipe is concerned. */
export type RowSwipe =
  /** Not decided yet. */
  | { readonly phase: 'pending' }
  /** Scrolling, held, or at the screen's edge: the swipe stays out of it. */
  | { readonly phase: 'off' }
  /** Sliding the row sideways by `dx`; `armed` once letting go acts. */
  | { readonly phase: 'swipe'; readonly dx: number; readonly armed: boolean };

/** What a swipe does: right pins or unpins, left is Done (or Close for a chat). */
export type RowSwipeAction = 'pin' | 'close';

/** A touch starting at `x` on a screen `screenWidth` wide. */
export const rowSwipeStart = (x: number, screenWidth: number): RowSwipe =>
  x < ROW_SWIPE_EDGE_PX || x > screenWidth - ROW_SWIPE_EDGE_PX
    ? { phase: 'off' }
    : { phase: 'pending' };

/**
 * The gesture after the finger moved by `dx`, `dy` from where it went down, `ms` after, on a row
 * `width` wide. The direction locks once: up or down first is a scroll, sideways first a swipe,
 * and a finger held for `ROW_HOLD_MS` belongs to the menu and the drag.
 */
export const rowSwipeMove = (
  gesture: RowSwipe,
  dx: number,
  dy: number,
  ms: number,
  width: number,
): RowSwipe => {
  if (gesture.phase === 'off') return gesture;
  if (gesture.phase === 'pending') {
    if (ms >= ROW_HOLD_MS) return { phase: 'off' };
    if (Math.abs(dy) > ROW_SWIPE_SCROLL_PX && Math.abs(dy) > Math.abs(dx)) return { phase: 'off' };
    if (Math.abs(dx) < ROW_SWIPE_LOCK_PX) return gesture;
  }
  return { phase: 'swipe', dx, armed: Math.abs(dx) >= width * ROW_SWIPE_SHARE };
};

/** What letting go does: the armed swipe's action, else nothing. */
export const rowSwipeEnd = (gesture: RowSwipe): RowSwipeAction | null =>
  gesture.phase === 'swipe' && gesture.armed ? (gesture.dx > 0 ? 'pin' : 'close') : null;
