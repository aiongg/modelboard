import type { Point } from '@modelboard/shared';
import { panBy, zoomAt, type Viewport } from './viewport.ts';

/**
 * Wheel input as pure functions. A mouse wheel zooms; a trackpad's two-finger scroll pans and its
 * pinch (which browsers report as ctrl+wheel) zooms. Events close in time form one stream; the
 * device and where the stream goes are decided on its first event and kept until it ends, so
 * momentum scrolling never changes course.
 */
export type InputDevice = 'mouse' | 'trackpad';

export const INPUT_DEVICE_PREFERENCES = ['auto', 'mouse', 'trackpad'] as const;
/** `auto` classifies each stream from its first event. */
export type InputDevicePreference = (typeof INPUT_DEVICE_PREFERENCES)[number];

export interface WheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  /** WheelEvent.deltaMode: 0 pixels, 1 lines, 2 pages. */
  readonly deltaMode: number;
  /** Chrome and Safari's legacy `wheelDeltaX`/`wheelDeltaY`; undefined where the browser lacks them. */
  readonly wheelDeltaX: number | undefined;
  readonly wheelDeltaY: number | undefined;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  /** Pointer position relative to the canvas. */
  readonly point: Point;
  /** Event time in milliseconds. */
  readonly timeStamp: number;
}

/** Where a stream's scrolling goes: the board, or the browser's own scrolling of the content. */
export type WheelTarget = 'board' | 'content';

export interface WheelStream {
  readonly device: InputDevice;
  readonly target: WheelTarget;
  readonly lastAt: number;
}

/** A longer pause ends a stream. Covers the gap between a trackpad gesture and its momentum. */
export const WHEEL_STREAM_GAP_MS = 300;

/** Legacy wheel delta per mouse wheel notch. */
const LEGACY_NOTCH = 120;
/** Chrome and Safari report trackpad scrolling as legacy delta = -3 × deltaY. */
const TRACKPAD_LEGACY_RATIO = -3;

export const isZoomWheel = (input: WheelInput): boolean => input.ctrlKey || input.metaKey;

/** A ctrl+wheel below this is a trackpad pinch; a mouse wheel notch reports more. */
const PINCH_BELOW_DELTA = 40;

/**
 * A trackpad pinch, whatever device is preferred or guessed. Chrome gives its events the legacy
 * delta of a whole mouse wheel notch, so only their small pixel delta tells them apart.
 */
const isPinch = (input: WheelInput): boolean =>
  input.ctrlKey && input.deltaMode === 0 && Math.abs(input.deltaY) < PINCH_BELOW_DELTA;

/**
 * Guesses the device from one event. Line or page deltas come from mouse wheels (Firefox).
 * Sideways movement without shift comes from a trackpad. Chrome and Safari count a mouse wheel
 * in whole notches of 120 in `wheelDeltaY`, but derive it from the pixel delta for a trackpad.
 */
export const classifyWheel = (input: WheelInput): InputDevice => {
  if (input.deltaMode !== 0) return 'mouse';
  if (input.deltaX !== 0 && !input.shiftKey) return 'trackpad';
  // macOS turns shift+wheel into sideways scrolling.
  const vertical = input.deltaY !== 0;
  const legacy = vertical ? input.wheelDeltaY : input.wheelDeltaX;
  if (legacy === undefined || legacy === 0) return 'trackpad';
  const delta = vertical ? input.deltaY : input.deltaX;
  const derivedFromPixels = Math.abs(legacy - TRACKPAD_LEGACY_RATIO * delta) < 1;
  return legacy % LEGACY_NOTCH === 0 && !derivedFromPixels ? 'mouse' : 'trackpad';
};

/** This event belongs to `stream`: it came soon enough after the stream's last one. */
export const continuesStream = (stream: WheelStream, input: WheelInput): boolean => {
  const gap = input.timeStamp - stream.lastAt;
  return gap >= 0 && gap <= WHEEL_STREAM_GAP_MS;
};

/** Continues `stream` if this event belongs to it, or starts a new one. */
export const nextWheelStream = (
  stream: WheelStream | null,
  input: WheelInput,
  overContent: boolean,
  preference: InputDevicePreference,
): WheelStream => {
  if (stream && continuesStream(stream, input)) {
    return { ...stream, lastAt: input.timeStamp };
  }
  return {
    device: preference === 'auto' ? classifyWheel(input) : preference,
    target: overContent && !isZoomWheel(input) ? 'content' : 'board',
    lastAt: input.timeStamp,
  };
};

export interface WheelResult {
  readonly stream: WheelStream;
  /** The new viewport, or null when the browser should scroll the content under the pointer. */
  readonly viewport: Viewport | null;
}

/**
 * Routes one wheel event. `overContent`: the pointer is over scrollable content of the active
 * window; it matters only for the first event of a stream. Zooming always goes to the board.
 */
export const routeWheel = (
  stream: WheelStream | null,
  viewport: Viewport,
  input: WheelInput,
  overContent: boolean,
  preference: InputDevicePreference,
): WheelResult => {
  const next = nextWheelStream(stream, input, overContent, preference);
  if (next.target === 'content' && !isZoomWheel(input)) return { stream: next, viewport: null };
  return { stream: next, viewport: applyWheel(viewport, input, next.device) };
};

const LINE_HEIGHT_PX = 16;
const PAGE_HEIGHT_PX = 800;
/** Zoom factor per mouse wheel notch. */
export const WHEEL_ZOOM_STEP = 1.1;
/** At most this many notches per event, for wheels that batch fast spins. */
const MAX_NOTCHES = 3;
/** macOS shrinks slow mouse wheel deltas to a few pixels; a notch pans at least this far. */
const MIN_MOUSE_PAN_PX = 60;
/** Trackpad pinches report small deltas; ctrl+scroll can report large ones. */
const MAX_PINCH_DELTA = 25;
const PINCH_SENSITIVITY = 0.01;

const notches = (input: WheelInput): number => {
  const legacy = input.wheelDeltaY;
  if (legacy === undefined || legacy % LEGACY_NOTCH !== 0) return 1;
  return Math.min(MAX_NOTCHES, Math.max(1, Math.abs(legacy) / LEGACY_NOTCH));
};

/**
 * Applies one wheel event to the board. Mouse: the wheel zooms about the pointer by a fixed step
 * per notch, whatever the delta, and shift (or a sideways wheel) pans horizontally. Trackpad:
 * scrolling pans, shift turns vertical scrolling horizontal. On both, ctrl/meta + wheel zooms
 * about the pointer; for a trackpad that is the pinch, which zooms with the fingers.
 */
export const applyWheel = (
  viewport: Viewport,
  input: WheelInput,
  device: InputDevice,
): Viewport => {
  const scale = input.deltaMode === 1 ? LINE_HEIGHT_PX : input.deltaMode === 2 ? PAGE_HEIGHT_PX : 1;
  const dx = input.deltaX * scale;
  const dy = input.deltaY * scale;

  if (device === 'mouse' && !isPinch(input)) {
    const sideways = input.shiftKey || dy === 0;
    if (sideways && !isZoomWheel(input)) {
      const delta = dx !== 0 ? dx : dy;
      if (delta === 0) return viewport;
      return panBy(viewport, -Math.sign(delta) * Math.max(Math.abs(delta), MIN_MOUSE_PAN_PX), 0);
    }
    if (dy === 0) return viewport;
    const factor = WHEEL_ZOOM_STEP ** (notches(input) * -Math.sign(dy));
    return zoomAt(viewport, input.point, factor);
  }

  if (isZoomWheel(input)) {
    const clamped = Math.max(-MAX_PINCH_DELTA, Math.min(MAX_PINCH_DELTA, dy));
    return zoomAt(viewport, input.point, Math.exp(-clamped * PINCH_SENSITIVITY));
  }
  if (input.shiftKey && dx === 0) return panBy(viewport, -dy, 0);
  return panBy(viewport, -dx, -dy);
};
