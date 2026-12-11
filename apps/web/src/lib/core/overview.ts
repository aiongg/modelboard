/** On-screen size below which chat body text stops being comfortable to read. */
export const READABLE_TEXT_PX = 11;

/**
 * On-screen sizes a working window keeps chat body text between on large screens: its UI is laid
 * out larger or smaller so the text never leaves this range, whatever the board zoom.
 */
export const LIVE_TEXT_PX = { min: 12, max: 16 } as const;

/**
 * The most a working window's UI is laid out larger. Further out the board shows previews, and
 * windows keep this scale underneath them.
 */
export const MAX_UI_SCALE = 1.5;

/**
 * UI scales a zoomed-out window's preview steps through, each √2 times the last, so text read at
 * the smallest readable size is at most √2 times that.
 */
export const OVERVIEW_SCALES = [1, Math.SQRT2, 2] as const;

const textSize = (chatTextPx: number): number => (chatTextPx > 0 ? chatTextPx : 16);

/**
 * How much larger a working window lays out its UI at board zoom `zoom`, so chat body text
 * (`chatTextPx` CSS pixels) reads between `LIVE_TEXT_PX.min` and `.max` on screen: below 1 when
 * zoomed in (the window shows more), above 1 when zoomed out, at most `MAX_UI_SCALE`.
 */
export const uiScale = (zoom: number, chatTextPx: number): number => {
  const onScreen = textSize(chatTextPx) * zoom;
  if (onScreen > LIVE_TEXT_PX.max) return LIVE_TEXT_PX.max / onScreen;
  if (onScreen < LIVE_TEXT_PX.min) return Math.min(MAX_UI_SCALE, LIVE_TEXT_PX.min / onScreen);
  return 1;
};

/**
 * How much larger a window lays out its preview at board zoom `zoom`: 1 while the window itself
 * is shown (its UI scale keeps the text readable); above 1 the board is in overview. Stepped, so
 * the preview reflows only when a step is crossed, never on every zoom tick. Null beyond the last
 * step, where a window has room for too few words and shows only its icon and title.
 */
export const overviewScale = (zoom: number, chatTextPx: number): number | null => {
  const textPx = textSize(chatTextPx);
  if (textPx * zoom * MAX_UI_SCALE >= LIVE_TEXT_PX.min - 1e-9) return 1;
  return OVERVIEW_SCALES.find((scale) => textPx * scale * zoom >= READABLE_TEXT_PX - 1e-9) ?? null;
};

/** How long the zoom rests before windows lay out their UI at a new scale. */
export const UI_SCALE_SETTLE_MS = 200;

/** Scales this close are the same: zoom arithmetic leaves noise that is not worth a reflow. */
const sameScale = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(a, b);

/**
 * Which UI scale windows lay out at, `restedMs` after the zoom last changed: the one shown until
 * the zoom has rested `UI_SCALE_SETTLE_MS`, then `target`. A new scale reflows every window, so
 * it waits for the end of a pinch, a wheel stream or a glide. `wait` is how long until the scale
 * should be read again; null once it is settled.
 */
export const settleUiScale = (
  shown: number,
  target: number,
  restedMs: number,
): { readonly scale: number; readonly wait: number | null } => {
  if (sameScale(shown, target)) return { scale: shown, wait: null };
  if (restedMs >= UI_SCALE_SETTLE_MS) return { scale: target, wait: null };
  return { scale: shown, wait: UI_SCALE_SETTLE_MS - restedMs };
};
