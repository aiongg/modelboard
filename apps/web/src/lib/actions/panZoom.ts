import type { Point } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';
import {
  applyWheel,
  applyZoomKey,
  gestureMode,
  IDLE_GESTURE,
  isTracking,
  reduceGesture,
  type GestureEvent,
  type GestureState,
} from '../core/gestures.ts';
import { isSameViewport, zoomAt, type Viewport } from '../core/viewport.ts';
import { isEditableTarget } from './keyboard.ts';

export interface PanZoomOptions {
  /** Read at event time, so the attachment is created once and never re-runs per frame. */
  readonly getViewport: () => Viewport;
  readonly onChange: (viewport: Viewport) => void;
}

/** Elements (and their descendants) that never start a pan: tool buttons, note grips… */
export const PAN_IGNORE_ATTR = 'data-pan-ignore';
/** Board items (notes). Mouse presses on them don't pan; touches do, so fingers can pinch. */
export const BOARD_ITEM_ATTR = 'data-board-item';
/** Scrollable content inside a window (a chat transcript): the wheel scrolls it, not the board. */
export const SCROLL_REGION_ATTR = 'data-scroll-region';

/** Safari's non-standard trackpad pinch event. */
interface SafariGestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

/**
 * Wires pointer, wheel and keyboard input on the canvas element to the pure gesture reducer.
 *
 * Pan: left-drag on empty canvas, middle-drag or space+drag anywhere, one finger on the canvas
 * or a note body, wheel / two-finger trackpad scroll. Zoom: ctrl/meta+wheel and trackpad pinch
 * about the pointer, two-finger touch pinch about the midpoint, + / - / 0 keys about the centre.
 */
export const panZoom =
  (options: PanZoomOptions): Attachment<HTMLElement> =>
  (node) => {
    let gesture: GestureState = IDLE_GESTURE;
    let spaceHeld = false;
    let safariScale = 1;

    const localPoint = (clientX: number, clientY: number): Point => {
      const rect = node.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };

    const commit = (next: Viewport) => {
      if (!isSameViewport(next, options.getViewport())) options.onChange(next);
    };

    const feed = (event: GestureEvent) => {
      const result = reduceGesture(gesture, options.getViewport(), event);
      gesture = result.state;
      node.dataset['gesture'] = gestureMode(gesture);
      commit(result.viewport);
    };

    const shouldTrack = (event: PointerEvent): boolean => {
      if (event.pointerType === 'touch' && gesture.pointers.length > 0) return true;
      if (event.button === 1) return true;
      if (event.button !== 0) return false;
      if (spaceHeld && event.pointerType !== 'touch') return true;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`[${PAN_IGNORE_ATTR}]`)) return false;
      if (event.pointerType !== 'touch' && target?.closest(`[${BOARD_ITEM_ATTR}]`)) return false;
      return true;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!shouldTrack(event)) return;
      if (event.pointerType !== 'touch') {
        // Touches are not captured or prevented, so a tap on a note still focuses its text.
        event.preventDefault();
        node.setPointerCapture(event.pointerId);
        // The prevented press doesn't move focus, so leave note editing explicitly.
        const active = document.activeElement;
        if (active instanceof HTMLElement && node.contains(active)) active.blur();
      }
      feed({
        type: 'down',
        pointerId: event.pointerId,
        point: localPoint(event.clientX, event.clientY),
      });
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!isTracking(gesture, event.pointerId)) return;
      feed({
        type: 'move',
        pointerId: event.pointerId,
        point: localPoint(event.clientX, event.clientY),
      });
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (isTracking(gesture, event.pointerId)) feed({ type: 'up', pointerId: event.pointerId });
    };

    const onWheel = (event: WheelEvent) => {
      const zooming = event.ctrlKey || event.metaKey;
      const target = event.target instanceof Element ? event.target : null;
      if (!zooming && target?.closest(`[${SCROLL_REGION_ATTR}]`)) return;
      const textarea = target?.closest('textarea');
      if (!zooming && textarea && textarea.scrollHeight > textarea.clientHeight) return;
      // Also stops the browser's own ctrl+wheel page zoom.
      event.preventDefault();
      commit(
        applyWheel(options.getViewport(), {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          point: localPoint(event.clientX, event.clientY),
        }),
      );
    };

    // Safari reports trackpad pinches as gesture events, and on iOS also touch pinches, which
    // the pointer handlers already cover. Both are always prevented to stop page zoom.
    const onSafariGestureStart = (event: Event) => {
      event.preventDefault();
      safariScale = 1;
    };
    const onSafariGestureChange = (event: Event) => {
      event.preventDefault();
      if (gesture.pointers.length > 0) return;
      const { scale, clientX, clientY } = event as SafariGestureEvent;
      if (scale <= 0) return;
      commit(zoomAt(options.getViewport(), localPoint(clientX, clientY), scale / safariScale));
      safariScale = scale;
    };

    // Pinching over the floating panels must not zoom the page either.
    const onWindowWheel = (event: WheelEvent) => {
      const onCanvas = event.target instanceof Node && node.contains(event.target);
      if (event.ctrlKey && !onCanvas) event.preventDefault();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (event.code === 'Space') {
        if (event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        if (!spaceHeld) {
          spaceHeld = true;
          node.dataset['space'] = 'held';
        }
        return;
      }
      if (event.altKey) return;
      const rect = node.getBoundingClientRect();
      const next = applyZoomKey(options.getViewport(), event.key, {
        x: rect.width / 2,
        y: rect.height / 2,
      });
      if (next) {
        // ctrl/meta + / - / 0 would otherwise zoom the whole page.
        event.preventDefault();
        commit(next);
      }
    };

    const releaseSpace = () => {
      spaceHeld = false;
      delete node.dataset['space'];
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') releaseSpace();
    };

    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('pointermove', onPointerMove);
    node.addEventListener('pointerup', onPointerEnd);
    node.addEventListener('pointercancel', onPointerEnd);
    node.addEventListener('lostpointercapture', onPointerEnd);
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('gesturestart', onSafariGestureStart);
    node.addEventListener('gesturechange', onSafariGestureChange);
    window.addEventListener('wheel', onWindowWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseSpace);

    return () => {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerEnd);
      node.removeEventListener('pointercancel', onPointerEnd);
      node.removeEventListener('lostpointercapture', onPointerEnd);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('gesturestart', onSafariGestureStart);
      node.removeEventListener('gesturechange', onSafariGestureChange);
      window.removeEventListener('wheel', onWindowWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpace);
    };
  };
