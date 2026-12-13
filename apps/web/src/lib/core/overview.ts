/**
 * The least zoom at which a board shows working windows. Their UI is laid out 1 / zoom times as
 * large, so text keeps its CSS size on screen. Further out the board shows previews.
 */
export const MIN_LIVE_ZOOM = 0.5;

/** The least zoom at which a window has room for enough words to show a preview. */
export const MIN_PREVIEW_ZOOM = 1 / 3;

/**
 * How much larger a working window lays out its UI at board zoom `zoom`. Under a preview a
 * window keeps the scale of `MIN_LIVE_ZOOM`.
 */
export const uiScale = (zoom: number): number => 1 / Math.max(zoom, MIN_LIVE_ZOOM);

/**
 * How much larger a window lays out its preview at board zoom `zoom`: 1 while the window itself
 * is shown, above 1 in overview. Null below `MIN_PREVIEW_ZOOM`, where a window shows only its
 * icon and title.
 */
export const overviewScale = (zoom: number): number | null => {
  if (zoom >= MIN_LIVE_ZOOM - 1e-9) return 1;
  return zoom >= MIN_PREVIEW_ZOOM - 1e-9 ? 1 / zoom : null;
};
