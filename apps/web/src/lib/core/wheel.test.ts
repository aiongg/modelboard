import { describe, expect, it } from 'vitest';
import { screenToWorld, type Viewport } from './viewport.ts';
import {
  classifyWheel,
  routeWheel,
  WHEEL_ZOOM_STEP,
  type InputDevicePreference,
  type WheelInput,
  type WheelStream,
} from './wheel.ts';

const wheel = (fields: Partial<WheelInput>): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  wheelDeltaX: undefined,
  wheelDeltaY: undefined,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  point: { x: 100, y: 100 },
  timeStamp: 0,
  ...fields,
});

const macMouse = (deltaY: number, timeStamp = 0) =>
  wheel({ deltaY, wheelDeltaY: -Math.sign(deltaY) * 120, timeStamp });
const macTrackpad = (deltaY: number, timeStamp = 0, deltaX = 0) =>
  wheel({ deltaX, deltaY, wheelDeltaY: -3 * deltaY, wheelDeltaX: -3 * deltaX, timeStamp });

const START: Viewport = { x: 0, y: 0, zoom: 1 };

/** Feeds events in order; `overContent` per event defaults to false. */
const run = (
  events: WheelInput[],
  options: { overContent?: boolean[]; preference?: InputDevicePreference } = {},
) => {
  let stream: WheelStream | null = null;
  let viewport = START;
  const routed: ('board' | 'content')[] = [];
  events.forEach((event, i) => {
    const result = routeWheel(
      stream,
      viewport,
      event,
      options.overContent?.[i] ?? false,
      options.preference ?? 'auto',
    );
    stream = result.stream;
    routed.push(result.viewport ? 'board' : 'content');
    if (result.viewport) viewport = result.viewport;
  });
  return { viewport, routed, stream: stream as WheelStream | null };
};

describe('classifyWheel', () => {
  it('tells mouse wheels from trackpads', () => {
    expect(classifyWheel(macMouse(4.000244140625))).toBe('mouse');
    expect(classifyWheel(wheel({ deltaY: 3, deltaMode: 1 }))).toBe('mouse');
    expect(classifyWheel(wheel({ deltaX: 4, shiftKey: true, wheelDeltaX: -120 }))).toBe('mouse');
    expect(classifyWheel(macTrackpad(7))).toBe('trackpad');
    expect(classifyWheel(macTrackpad(40))).toBe('trackpad');
    expect(classifyWheel(wheel({ deltaX: 2, deltaY: 1 }))).toBe('trackpad');
  });
});

describe('routeWheel', () => {
  it('zooms a mouse wheel about the pointer by one fixed step per notch', () => {
    const point = { x: 300, y: 200 };
    const before = screenToWorld(START, point);
    const { viewport } = run([
      { ...macMouse(-4), point },
      { ...macMouse(-40, 50), point },
    ]);
    expect(viewport.zoom).toBeCloseTo(WHEEL_ZOOM_STEP ** 2);
    const after = screenToWorld(viewport, point);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('pans with trackpad scrolling, sideways with a shifted mouse wheel', () => {
    expect(run([macTrackpad(10, 0, 5)]).viewport).toEqual({ x: -5, y: -10, zoom: 1 });
    const shifted = wheel({ deltaX: 4, shiftKey: true, wheelDeltaX: -120 });
    expect(run([shifted]).viewport).toEqual({ x: -60, y: 0, zoom: 1 });
    expect(run([macTrackpad(10)], { preference: 'mouse' }).viewport.zoom).toBeLessThan(1);
  });

  it('zooms a pinch with the fingers, though Chrome reports each event as a mouse notch', () => {
    const pinch = wheel({ deltaY: -2, wheelDeltaY: 120, ctrlKey: true });
    for (const preference of ['auto', 'mouse'] as const) {
      expect(run([pinch], { preference }).viewport.zoom).toBeCloseTo(Math.exp(0.02));
    }
  });

  it('keeps the device for the whole stream, momentum included', () => {
    // Momentum tails can look like mouse notches; the stream stays a trackpad pan.
    const { viewport, stream } = run([macTrackpad(5, 0), macMouse(40, 16), macMouse(40, 290)]);
    expect(stream?.device).toBe('trackpad');
    expect(viewport.zoom).toBe(1);
    expect(run([macTrackpad(5, 0), macMouse(4, 1000)]).stream?.device).toBe('mouse');
  });

  it('keeps a stream on the board or in the content it started over', () => {
    const events = [macTrackpad(5, 0), macTrackpad(5, 16), macTrackpad(5, 32)];
    expect(run(events, { overContent: [false, true, true] }).routed).toEqual([
      'board',
      'board',
      'board',
    ]);
    expect(run(events, { overContent: [true, false, false] }).routed).toEqual([
      'content',
      'content',
      'content',
    ]);
    // Pinching always zooms the board, even over the active window's transcript.
    const pinch = wheel({ deltaY: -2, ctrlKey: true });
    expect(run([pinch], { overContent: [true] }).routed).toEqual(['board']);
  });
});
