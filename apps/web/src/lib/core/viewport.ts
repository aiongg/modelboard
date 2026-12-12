import type { Point, Rect, Size } from '@modelboard/shared';

/**
 * Maps world coordinates to screen coordinates: `screen = world * zoom + (x, y)`.
 * (x, y) is where the world origin sits on screen, in CSS pixels.
 */
export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const ZOOM_STEP = 1.2;
export const INITIAL_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

export const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const screenToWorld = (viewport: Viewport, point: Point): Point => ({
  x: (point.x - viewport.x) / viewport.zoom,
  y: (point.y - viewport.y) / viewport.zoom,
});

export const worldToScreen = (viewport: Viewport, point: Point): Point => ({
  x: point.x * viewport.zoom + viewport.x,
  y: point.y * viewport.zoom + viewport.y,
});

export const panBy = (viewport: Viewport, dx: number, dy: number): Viewport => ({
  ...viewport,
  x: viewport.x + dx,
  y: viewport.y + dy,
});

/** Sets the zoom (clamped) while keeping the world point under `anchor` at `anchor`. */
export const zoomTo = (viewport: Viewport, anchor: Point, zoom: number): Viewport => {
  const nextZoom = clampZoom(zoom);
  const world = screenToWorld(viewport, anchor);
  return {
    x: anchor.x - world.x * nextZoom,
    y: anchor.y - world.y * nextZoom,
    zoom: nextZoom,
  };
};

/** Multiplies the zoom by `factor` (clamped) while keeping the point under `anchor` fixed. */
export const zoomAt = (viewport: Viewport, anchor: Point, factor: number): Viewport =>
  zoomTo(viewport, anchor, viewport.zoom * factor);

export const visibleWorldRect = (viewport: Viewport, screen: Size): Rect => {
  const topLeft = screenToWorld(viewport, { x: 0, y: 0 });
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: screen.width / viewport.zoom,
    height: screen.height / viewport.zoom,
  };
};

export const centreOf = (rect: Rect): Point => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

export const isSameViewport = (a: Viewport, b: Viewport): boolean =>
  a.x === b.x && a.y === b.y && a.zoom === b.zoom;

/**
 * The viewport that shows all of `rect` inside `screen` with `padding` around it. The zoom never
 * exceeds `maxZoom`, so a few small windows are centred rather than enlarged.
 */
export const fitRect = (rect: Rect, screen: Size, padding: number, maxZoom = 1): Viewport => {
  const zoom = clampZoom(
    Math.min(
      maxZoom,
      Math.max(1, screen.width - 2 * padding) / rect.width,
      Math.max(1, screen.height - 2 * padding) / rect.height,
    ),
  );
  return {
    x: (screen.width - rect.width * zoom) / 2 - rect.x * zoom,
    y: (screen.height - rect.height * zoom) / 2 - rect.y * zoom,
    zoom,
  };
};

/** Screen pixels left around a window that is zoomed to. */
export const FOCUS_PADDING = 24;
export const FOCUS_MAX_ZOOM = 1.25;

/** The viewport that centres `rect` (a window) as large as it can be read comfortably. */
export const focusViewport = (rect: Rect, screen: Size): Viewport =>
  fitRect(rect, screen, FOCUS_PADDING, FOCUS_MAX_ZOOM);

/**
 * The viewport at `progress` (0 to 1, eased out) of a glide. The zoom changes geometrically and
 * the pan follows it, so the board scales about one fixed screen point instead of swerving.
 */
export const glideViewport = (from: Viewport, to: Viewport, progress: number): Viewport => {
  if (progress >= 1) return to;
  const eased = 1 - (1 - progress) ** 3;
  const zoom = from.zoom * (to.zoom / from.zoom) ** eased;
  const share = to.zoom === from.zoom ? eased : (zoom - from.zoom) / (to.zoom - from.zoom);
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
    zoom,
  };
};
