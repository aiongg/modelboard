import { cellRect, type Point } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  cellActivities,
  cellCentre,
  levelCamera,
  minimapRows,
  occupiedCells,
  OVERVIEW_MAX_SHARE,
  pannedView,
  routeLevelWheel,
  scanZoom,
  steppedView,
  workCamera,
  type LevelView,
  type LevelWheelStream,
} from './boardLevels.ts';
import { screenToWorld, worldToScreen } from './viewport.ts';
import type { WheelInput } from './wheel.ts';

const canvas = { width: 1600, height: 900 };
const origin = { col: 0, row: 0 };
const work: LevelView = { level: 'work', cell: { col: 2, row: 1 }, scanCentre: null };

describe('level cameras', () => {
  it('fits one cell to the canvas in Work, letterboxed', () => {
    const camera = workCamera(work.cell, canvas);
    const rect = cellRect(work.cell);
    expect(camera.zoom).toBeCloseTo(0.75);
    const topLeft = worldToScreen(camera, rect);
    expect(topLeft.y).toBeCloseTo(0);
    expect(topLeft.x).toBeCloseTo((1600 - 1920 * 0.75) / 2);
  });

  it('shows two and a half cells across in Scan, and Overview always further out', () => {
    expect(scanZoom(canvas)).toBeCloseTo(1600 / (2.5 * 2016));
    const one = levelCamera({ ...work, level: 'overview' }, [], canvas);
    expect(one.zoom).toBeLessThanOrEqual(OVERVIEW_MAX_SHARE * scanZoom(canvas) + 1e-9);
    const spread = [origin, { col: 4, row: 2 }];
    const wide = levelCamera({ ...work, level: 'overview' }, spread, canvas);
    // Both corners of the margin around the occupied cells are on the canvas.
    for (const cell of [
      { col: -1, row: -1 },
      { col: 5, row: 3 },
    ]) {
      const p = worldToScreen(wide, cellCentre(cell));
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(canvas.width);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(canvas.height);
    }
  });
});

describe('steppedView', () => {
  it('keeps the current cell centred going out and goes to the pointer going in', () => {
    const scan = steppedView(work, 1, { x: 0, y: 0 });
    expect(scan).toEqual({ level: 'scan', cell: work.cell, scanCentre: cellCentre(work.cell) });
    const overview = steppedView(scan, 1, null);
    expect(overview.level).toBe('overview');
    expect(steppedView(overview, 1, null)).toEqual(overview);

    const camera = levelCamera(overview, [work.cell], canvas);
    const pointer = worldToScreen(camera, cellCentre(origin));
    const back = steppedView(overview, -1, screenToWorld(camera, pointer));
    expect(back).toEqual({ level: 'scan', cell: origin, scanCentre: cellCentre(origin) });
    expect(steppedView(back, -1, null)).toMatchObject({ level: 'work', cell: origin });
  });

  it('follows the cell at the centre while Scan pans, and never pans Work', () => {
    const scan = steppedView(work, 1, null);
    const camera = levelCamera({ ...scan, scanCentre: cellCentre(origin) }, [], canvas);
    expect(pannedView(scan, camera, canvas)?.cell).toEqual(origin);
    expect(pannedView(work, camera, canvas)).toBeNull();
  });
});

const wheel = (over: Partial<WheelInput> & { timeStamp: number }): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  wheelDeltaX: undefined,
  wheelDeltaY: undefined,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  point: { x: 100, y: 100 },
  ...over,
});

const notch = (deltaY: number, timeStamp: number) =>
  wheel({ deltaY, wheelDeltaY: -1.2 * deltaY, timeStamp });

describe('routeLevelWheel', () => {
  const viewport = { x: 0, y: 0, zoom: 0.3 };

  it('steps a level per mouse notch, down out and up in at the pointer', () => {
    let stream: LevelWheelStream | null = null;
    const steps: unknown[] = [];
    for (const [delta, at] of [
      [100, 0],
      [100, 50],
      [-100, 100],
    ] as const) {
      const result = routeLevelWheel(stream, viewport, notch(delta, at), false, 'auto', 'scan');
      stream = result.stream;
      steps.push(result.action);
    }
    const point: Point = { x: 100, y: 100 };
    expect(steps).toEqual([
      { kind: 'step', step: 1, point },
      { kind: 'step', step: 1, point },
      { kind: 'step', step: -1, point },
    ]);
  });

  it('pans with the trackpad outside Work only', () => {
    const scroll = wheel({ deltaX: 5, deltaY: 20, timeStamp: 0 });
    expect(routeLevelWheel(null, viewport, scroll, false, 'auto', 'scan').action).toEqual({
      kind: 'pan',
      viewport: { x: -5, y: -20, zoom: 0.3 },
    });
    expect(routeLevelWheel(null, viewport, scroll, false, 'auto', 'work').action).toEqual({
      kind: 'none',
    });
    expect(routeLevelWheel(null, viewport, scroll, true, 'auto', 'work').action).toEqual({
      kind: 'content',
    });
  });

  it('steps once per pinch, after enough of it', () => {
    let stream: LevelWheelStream | null = null;
    const kinds: string[] = [];
    for (let t = 0; t < 10; t += 1) {
      const pinch = wheel({ deltaY: -4, ctrlKey: true, timeStamp: t * 16 });
      const result = routeLevelWheel(stream, viewport, pinch, true, 'auto', 'work');
      stream = result.stream;
      kinds.push(result.action.kind === 'step' ? `step ${String(result.action.step)}` : 'none');
    }
    expect(kinds).toEqual(['none', 'none', 'step -1', ...Array<string>(7).fill('none')]);
    const later = wheel({ deltaY: 30, ctrlKey: true, timeStamp: 2000 });
    expect(routeLevelWheel(stream, viewport, later, false, 'auto', 'work').action).toMatchObject({
      kind: 'step',
      step: 1,
    });
  });
});

describe('minimap', () => {
  it('covers the occupied cells and the current one with a margin', () => {
    const occupied = occupiedCells([
      { x: 10, y: 10, width: 400, height: 300 },
      { x: 100, y: 100, width: 400, height: 300 },
      { ...cellRect({ col: 1, row: 0 }), width: 100, height: 100 },
    ]);
    expect(occupied).toEqual([origin, { col: 1, row: 0 }]);
    const rows = minimapRows(occupied, { col: 1, row: 0 });
    expect(rows.map((r) => r.length)).toEqual([4, 4, 4]);
    expect(rows[1]?.map((c) => (c.current ? 'C' : c.occupied ? 'o' : '.')).join('')).toBe('.oC.');
    const activity = cellActivities([
      { rect: { x: 10, y: 10, width: 400, height: 300 }, activity: 'working' },
      { rect: { x: 100, y: 100, width: 400, height: 300 }, activity: 'waiting' },
      { rect: { x: 200, y: 100, width: 400, height: 300 }, activity: 'unread' },
    ]);
    expect([...activity]).toEqual([['0,0', 'waiting']]);
  });
});
