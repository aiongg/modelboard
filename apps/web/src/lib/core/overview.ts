/** On-screen size below which chat body text stops being comfortable to read. */
export const READABLE_TEXT_PX = 11;

/**
 * UI scales a zoomed-out window steps through, each √2 times the last, so text read at the
 * smallest readable size is at most √2 times that.
 */
export const OVERVIEW_SCALES = [1, Math.SQRT2, 2] as const;

/**
 * How much larger a window lays out its content at board zoom `zoom`, so chat body text
 * (`chatTextPx` CSS pixels) reads at `READABLE_TEXT_PX` or a little more on screen. 1 at every
 * zoom where the text is readable as it is; above 1 the board is in overview. Stepped, so
 * content reflows only when a step is crossed, never on every zoom tick. Null beyond the last
 * step, where a window has room for too few words and shows only its icon and title.
 */
export const overviewScale = (zoom: number, chatTextPx: number): number | null => {
  const textPx = chatTextPx > 0 ? chatTextPx : 16;
  return OVERVIEW_SCALES.find((scale) => textPx * scale * zoom >= READABLE_TEXT_PX - 1e-9) ?? null;
};
