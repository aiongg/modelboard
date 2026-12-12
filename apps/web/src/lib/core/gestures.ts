import type { Point } from '@modelboard/shared';
import { panBy, zoomAt, zoomTo, ZOOM_STEP, type Viewport } from './viewport.ts';

/**
 * Pointer gestures as a pure reducer. One tracked pointer pans; two pinch (zoom about their
 * midpoint while the midpoint's movement pans). Further pointers are ignored. Deciding which
 * pointers to feed in (empty canvas, middle button, space held…) is the DOM layer's job.
 */
export interface TrackedPointer {
  readonly id: number;
  readonly point: Point;
}

export interface GestureState {
  /** At most two pointers, in the order they went down. */
  readonly pointers: readonly TrackedPointer[];
}

export type GestureMode = 'idle' | 'panning' | 'pinching';

export type GestureEvent =
  | { readonly type: 'down'; readonly pointerId: number; readonly point: Point }
  | { readonly type: 'move'; readonly pointerId: number; readonly point: Point }
  | { readonly type: 'up'; readonly pointerId: number };

export interface GestureResult {
  readonly state: GestureState;
  readonly viewport: Viewport;
}

export const IDLE_GESTURE: GestureState = { pointers: [] };

export const gestureMode = (state: GestureState): GestureMode =>
  state.pointers.length === 0 ? 'idle' : state.pointers.length === 1 ? 'panning' : 'pinching';

export const isTracking = (state: GestureState, pointerId: number): boolean =>
  state.pointers.some((p) => p.id === pointerId);

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export const reduceGesture = (
  state: GestureState,
  viewport: Viewport,
  event: GestureEvent,
): GestureResult => {
  switch (event.type) {
    case 'down': {
      if (state.pointers.length >= 2 || isTracking(state, event.pointerId)) {
        return { state, viewport };
      }
      return {
        state: { pointers: [...state.pointers, { id: event.pointerId, point: event.point }] },
        viewport,
      };
    }
    case 'move': {
      if (!isTracking(state, event.pointerId)) return { state, viewport };
      const pointers = state.pointers.map((p) =>
        p.id === event.pointerId ? { id: p.id, point: event.point } : p,
      );
      const [prevA, prevB] = state.pointers;
      const [nextA, nextB] = pointers;
      if (!prevA || !nextA) return { state, viewport };

      if (!prevB || !nextB) {
        const panned = panBy(
          viewport,
          nextA.point.x - prevA.point.x,
          nextA.point.y - prevA.point.y,
        );
        return { state: { pointers }, viewport: panned };
      }

      const prevMid = midpoint(prevA.point, prevB.point);
      const nextMid = midpoint(nextA.point, nextB.point);
      const prevDistance = distance(prevA.point, prevB.point);
      const nextDistance = distance(nextA.point, nextB.point);
      const factor = prevDistance > 0 && nextDistance > 0 ? nextDistance / prevDistance : 1;
      const panned = panBy(viewport, nextMid.x - prevMid.x, nextMid.y - prevMid.y);
      return { state: { pointers }, viewport: zoomAt(panned, nextMid, factor) };
    }
    case 'up': {
      if (!isTracking(state, event.pointerId)) return { state, viewport };
      // The remaining pointer keeps its last position, so pinch → pan continues without a jump.
      return {
        state: { pointers: state.pointers.filter((p) => p.id !== event.pointerId) },
        viewport,
      };
    }
  }
};

/** Keyboard zoom: + / = zooms in, - / _ zooms out, 0 resets to 100 %, all about `centre`. */
export const applyZoomKey = (viewport: Viewport, key: string, centre: Point): Viewport | null => {
  switch (key) {
    case '+':
    case '=':
      return zoomAt(viewport, centre, ZOOM_STEP);
    case '-':
    case '_':
      return zoomAt(viewport, centre, 1 / ZOOM_STEP);
    case '0':
      return zoomTo(viewport, centre, 1);
    default:
      return null;
  }
};
