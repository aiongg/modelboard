import type { Point } from '@modelboard/shared';
import type { Attachment } from 'svelte/attachments';
import {
  applyZoomKey,
  gestureMode,
  IDLE_GESTURE,
  isTracking,
  reduceGesture,
  type GestureEvent,
  type GestureState,
} from '../core/gestures.ts';
import { isSameViewport, zoomAt, type Viewport } from '../core/viewport.ts';
import {
  boardMoved,
  INITIAL_POINTER_ARMING,
  pointerAt,
  routeWheel,
  type InputDevicePreference,
  type PointerArming,
  type WheelStream,
} from '../core/wheel.ts';
import { isEditableTarget } from './keyboard.ts';

/**
 * Read only in event handlers, never while the attachment sets up: the attachment runs in an
 * effect, so a reactive read there would recreate it on every change and drop gestures in
 * progress.
 */
export interface PanZoomOptions {
  readonly getViewport: () => Viewport;
  readonly onChange: (viewport: Viewport) => void;
  /** Read at the start of each wheel stream. */
  readonly getInputDevice: () => InputDevicePreference;
}

/** Elements (and their descendants) that never start a pan: tool buttons, note grips… */
export const PAN_IGNORE_ATTR = 'data-pan-ignore';
/** Board items (notes). Mouse presses on them don't pan; touches do, so fingers can pinch. */
export const BOARD_ITEM_ATTR = 'data-board-item';
/** Scrollable content inside a window (a chat transcript, a note); textareas count too. */
export const SCROLL_REGION_ATTR = 'data-scroll-region';

/** Safari's non-standard trackpad pinch event. */
interface SafariGestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

/** Chrome and Safari's non-standard wheel deltas, counted in notches of 120 for mouse wheels. */
interface LegacyWheelEvent extends WheelEvent {
  readonly wheelDeltaX?: number;
  readonly wheelDeltaY?: number;
}

const canScroll = (element: Element): boolean =>
  element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth;

/** The pointer is over content a board item scrolls itself, and it has something to scroll. */
const isOverContent = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  const item = target.closest(`[${BOARD_ITEM_ATTR}]`);
  if (!item) return false;
  const region = target.closest(`[${SCROLL_REGION_ATTR}], textarea`);
  return region !== null && item.contains(region) && canScroll(region);
};

/** Editable fields, links and selected text keep the browser's context menu. */
const opensContextMenu = (event: MouseEvent): boolean => {
  const target = event.target;
  if (isEditableTarget(target)) return true;
  if (target instanceof Element && target.closest('a[href]')) return true;
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i += 1) {
    for (const rect of selection.getRangeAt(i).getClientRects()) {
      if (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      ) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Wires pointer, wheel and keyboard input on the canvas element to the pure gesture reducer and
 * wheel router.
 *
 * Pan: left-drag on empty canvas; middle-drag or space+drag anywhere; right-drag anywhere except
 * on editable fields, links and selected text, which keep their context menu; one finger on the
 * canvas or a note body; two-finger trackpad scroll; shift+mouse wheel (horizontal).
 * Zoom: mouse wheel, ctrl/meta+wheel and trackpad pinch about the pointer; two-finger touch pinch
 * about the midpoint; + / - / 0 keys about the centre.
 *
 * Whether the wheel comes from a mouse or a trackpad is the device preference, or in `auto` a
 * guess from the first event of each stream. A plain wheel stream that starts over a window's
 * scrollable content (transcript, note, overflowing textarea) scrolls it, if the pointer moved
 * there since the board last moved and the zoom is at least 50 %; otherwise the wheel drives the
 * board. A stream keeps its target until it ends.
 */
export const panZoom =
  (options: PanZoomOptions): Attachment<HTMLElement> =>
  (node) => {
    let gesture: GestureState = IDLE_GESTURE;
    let spaceHeld = false;
    let safariScale = 1;
    let wheelStream: WheelStream | null = null;
    let lastPointerType = 'mouse';
    let arming: PointerArming = INITIAL_POINTER_ARMING;
    // Set from the first pointer report, not here: the attachment runs in an effect, and reading
    // the viewport during setup would recreate it on every board move.
    let seenViewport: Viewport | null = null;

    // Any change counts, wherever it came from (wheel, drag, keys, zoom buttons, deep links).
    // Checked before each pointer report, so the anchor is where the pointer was when it moved.
    const trackPointer = (clientX: number, clientY: number) => {
      const viewport = options.getViewport();
      if (seenViewport && !isSameViewport(viewport, seenViewport)) arming = boardMoved(arming);
      seenViewport = viewport;
      arming = pointerAt(arming, { x: clientX, y: clientY });
    };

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
      if (event.button === 2) return !opensContextMenu(event);
      if (event.button !== 0) return false;
      if (spaceHeld && event.pointerType !== 'touch') return true;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`[${PAN_IGNORE_ATTR}]`)) return false;
      if (event.pointerType !== 'touch' && target?.closest(`[${BOARD_ITEM_ATTR}]`)) return false;
      return true;
    };

    const onPointerDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType;
      if (!shouldTrack(event)) return;
      if (event.pointerType !== 'touch') {
        // Touches are not captured or prevented, so a tap on a note still focuses its text.
        event.preventDefault();
        node.setPointerCapture(event.pointerId);
        // The prevented press doesn't move focus, so leave note editing explicitly. A right-drag
        // pans without ending typing.
        const active = document.activeElement;
        if (event.button !== 2 && active instanceof HTMLElement && node.contains(active)) {
          active.blur();
        }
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

    // Mac and Linux open the menu on press, Windows on release; either way only menu targets
    // keep it. Touch long-presses keep theirs, which also select text.
    const onContextMenu = (event: MouseEvent) => {
      if (lastPointerType !== 'touch' && !opensContextMenu(event)) event.preventDefault();
    };

    const onWheel = (event: WheelEvent) => {
      const legacy = event as LegacyWheelEvent;
      trackPointer(event.clientX, event.clientY);
      const result = routeWheel(
        wheelStream,
        options.getViewport(),
        {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          wheelDeltaX: legacy.wheelDeltaX,
          wheelDeltaY: legacy.wheelDeltaY,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          point: localPoint(event.clientX, event.clientY),
          timeStamp: event.timeStamp,
        },
        {
          overContent: isOverContent(event.target),
          pointerMoved: arming.moved,
          preference: options.getInputDevice(),
        },
      );
      wheelStream = result.stream;
      if (!result.viewport) return;
      // Also stops the browser's own ctrl+wheel page zoom and the trackpad's history swipe.
      event.preventDefault();
      commit(result.viewport);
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

    // Capture phase, so a drag-pan move is seen before it moves the board.
    const onAnyPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') trackPointer(event.clientX, event.clientY);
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
    node.addEventListener('contextmenu', onContextMenu);
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('gesturestart', onSafariGestureStart);
    node.addEventListener('gesturechange', onSafariGestureChange);
    window.addEventListener('wheel', onWindowWheel, { passive: false });
    window.addEventListener('pointermove', onAnyPointerMove, { capture: true, passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseSpace);

    return () => {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerEnd);
      node.removeEventListener('pointercancel', onPointerEnd);
      node.removeEventListener('lostpointercapture', onPointerEnd);
      node.removeEventListener('contextmenu', onContextMenu);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('gesturestart', onSafariGestureStart);
      node.removeEventListener('gesturechange', onSafariGestureChange);
      window.removeEventListener('wheel', onWindowWheel);
      window.removeEventListener('pointermove', onAnyPointerMove, { capture: true });
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpace);
    };
  };
