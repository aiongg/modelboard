/** Width and height in screen pixels. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A point in the stage's pixels, from its top left corner. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * How a zoomable picture shows: `scale` times its fit size, its centre moved by (`x`, `y`)
 * from where it sits at fit.
 */
export interface ZoomView {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** Where a picture sits at fit, on a stage of a given size. */
export interface ZoomFrame {
  readonly stage: Size;
  /** The picture's centre at fit. */
  readonly centre: Point;
  /** The picture's size at fit. */
  readonly base: Size;
  /** The largest `scale`. */
  readonly maxScale: number;
  /** The `scale` a double tap zooms to. */
  readonly closeScale: number;
}

export const FIT: ZoomView = { scale: 1, x: 0, y: 0 };

/** The furthest zoom, as a multiple of the fit size, unless 2:1 pixels is further. */
const MAX_FIT_MULTIPLE = 8;
/** A double tap zooms this far, or to 1:1 pixels if that is further. */
const CLOSE_FIT_MULTIPLE = 2.5;

/**
 * The frame for a picture of `natural` size shown inside `box` (a rect on the stage): scaled
 * down to fit the box, never up, and centred in it.
 */
export const zoomFrame = (natural: Size, stage: Size, box: Point & Size): ZoomFrame | null => {
  if (natural.width <= 0 || natural.height <= 0 || box.width <= 0 || box.height <= 0) return null;
  const fit = Math.min(1, box.width / natural.width, box.height / natural.height);
  const maxScale = Math.max(MAX_FIT_MULTIPLE, 2 / fit);
  return {
    stage,
    centre: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    base: { width: natural.width * fit, height: natural.height * fit },
    maxScale,
    closeScale: Math.min(maxScale, Math.max(CLOSE_FIT_MULTIPLE, 1 / fit)),
  };
};

/**
 * The offsets one axis allows: a picture narrower than the stage stays on it, a wider one keeps
 * the stage covered.
 */
const clampAxis = (offset: number, centre: number, size: number, stage: number): number => {
  const a = size / 2 - centre;
  const b = stage - size / 2 - centre;
  return Math.min(Math.max(offset, Math.min(a, b)), Math.max(a, b));
};

/** `view` with its scale between fit and the frame's furthest, and the picture in bounds. */
export const clampView = (view: ZoomView, frame: ZoomFrame): ZoomView => {
  const scale = Math.min(Math.max(view.scale, 1), frame.maxScale);
  if (scale <= 1.0001) return FIT;
  return {
    scale,
    x: clampAxis(view.x, frame.centre.x, frame.base.width * scale, frame.stage.width),
    y: clampAxis(view.y, frame.centre.y, frame.base.height * scale, frame.stage.height),
  };
};

/** `view` zoomed to `scale`, keeping the picture's point under `at` where it is. */
export const zoomAt = (view: ZoomView, frame: ZoomFrame, at: Point, scale: number): ZoomView => {
  const ratio = scale / view.scale;
  const ux = at.x - frame.centre.x - view.x;
  const uy = at.y - frame.centre.y - view.y;
  return clampView(
    { scale, x: at.x - frame.centre.x - ux * ratio, y: at.y - frame.centre.y - uy * ratio },
    frame,
  );
};

/** `view` moved by (`dx`, `dy`) as far as its bounds allow. */
export const panBy = (view: ZoomView, frame: ZoomFrame, dx: number, dy: number): ZoomView =>
  clampView({ scale: view.scale, x: view.x + dx, y: view.y + dy }, frame);

/** `at` is on the picture as `view` shows it. */
export const onPicture = (view: ZoomView, frame: ZoomFrame, at: Point): boolean =>
  Math.abs(at.x - frame.centre.x - view.x) <= (frame.base.width * view.scale) / 2 &&
  Math.abs(at.y - frame.centre.y - view.y) <= (frame.base.height * view.scale) / 2;

/** A double tap at `at`: back to fit when zoomed, else closer in about that point. */
export const toggleZoom = (view: ZoomView, frame: ZoomFrame, at: Point): ZoomView =>
  view.scale > 1 ? FIT : zoomAt(view, frame, at, frame.closeScale);
