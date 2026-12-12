import {
  cellAt,
  cellKey,
  cellOf,
  cellRect,
  SCREEN_GAP,
  SCREEN_WIDTH,
  type Point,
  type Rect,
  type ScreenCell,
  type Size,
} from '@modelboard/shared';
import type { AgentActivity } from './agentStatus.ts';
import { moreUrgent } from './attention.ts';
import { centreOf, clampZoom, fitRect, MAX_ZOOM, type Viewport } from './viewport.ts';
import {
  applyWheel,
  continuesStream,
  isZoomWheel,
  nextWheelStream,
  type InputDevicePreference,
  type WheelInput,
  type WheelStream,
} from './wheel.ts';

/**
 * Large screens show the board at one of three levels. Work: one cell fills the canvas, its
 * windows live. Scan: about two and a half cells across, windows as compact cards, free pan.
 * Overview: every occupied cell, windows as icon and title.
 */
export const BOARD_LEVELS = ['work', 'scan', 'overview'] as const;
export type BoardLevel = (typeof BOARD_LEVELS)[number];

/** 1 steps out (towards Overview), -1 in (towards Work). */
export type LevelStep = 1 | -1;

export const LEVEL_LABELS: Readonly<Record<BoardLevel, string>> = {
  work: 'Work',
  scan: 'Scan',
  overview: 'Overview',
};

/** What the board shows: the level, the cell it is on, and where Scan was last centred. */
export interface LevelView {
  readonly level: BoardLevel;
  /** Work shows this cell; Scan follows it as it pans; zooming out keeps it centred. */
  readonly cell: ScreenCell;
  /** World point at the centre of the canvas in Scan; null until Scan was shown. */
  readonly scanCentre: Point | null;
}

export const stepLevel = (level: BoardLevel, step: LevelStep): BoardLevel =>
  BOARD_LEVELS[Math.min(2, Math.max(0, BOARD_LEVELS.indexOf(level) + step))] ?? level;

/** How many cells span the canvas width in Scan. */
export const SCAN_CELLS_ACROSS = 2.5;
/** Overview zooms at most this share of Scan's zoom, so it is always a step further out. */
export const OVERVIEW_MAX_SHARE = 0.6;

const PITCH = SCREEN_WIDTH + SCREEN_GAP;

export const cellCentre = (cell: ScreenCell): Point => centreOf(cellRect(cell));

/** One cell fitted to the canvas, letterboxed. */
export const workCamera = (cell: ScreenCell, canvas: Size): Viewport =>
  fitRect(cellRect(cell), canvas, 0, MAX_ZOOM);

export const workZoom = (canvas: Size): number => workCamera({ col: 0, row: 0 }, canvas).zoom;

export const scanZoom = (canvas: Size): number =>
  clampZoom(canvas.width / (SCAN_CELLS_ACROSS * PITCH));

/** Scan's zoom with `centre` (world) at the centre of the canvas. */
export const scanCamera = (centre: Point, canvas: Size): Viewport => {
  const zoom = scanZoom(canvas);
  return {
    x: canvas.width / 2 - centre.x * zoom,
    y: canvas.height / 2 - centre.y * zoom,
    zoom,
  };
};

/** The cells holding a window. */
export const occupiedCells = (rects: Iterable<Rect>): ScreenCell[] => {
  const cells = new Map<string, ScreenCell>();
  for (const rect of rects) {
    const cell = cellOf(rect);
    cells.set(cellKey(cell), cell);
  }
  return [...cells.values()];
};

/** Column and row ranges, both ends included. */
export interface CellBounds {
  readonly minCol: number;
  readonly maxCol: number;
  readonly minRow: number;
  readonly maxRow: number;
}

/** The cells spanning `cells` and `current`, with one cell of margin all round. */
export const cellBounds = (cells: readonly ScreenCell[], current: ScreenCell): CellBounds => {
  const all = [...cells, current];
  const cols = all.map((c) => c.col);
  const rows = all.map((c) => c.row);
  return {
    minCol: Math.min(...cols) - 1,
    maxCol: Math.max(...cols) + 1,
    minRow: Math.min(...rows) - 1,
    maxRow: Math.max(...rows) + 1,
  };
};

const boundsRect = (bounds: CellBounds): Rect => {
  const first = cellRect({ col: bounds.minCol, row: bounds.minRow });
  const last = cellRect({ col: bounds.maxCol, row: bounds.maxRow });
  return {
    x: first.x,
    y: first.y,
    width: last.x + last.width - first.x,
    height: last.y + last.height - first.y,
  };
};

/**
 * Every occupied cell with a cell of margin, fitted to the canvas, at most `OVERVIEW_MAX_SHARE`
 * of Scan's zoom. On an empty board, the current cell and its margin.
 */
export const overviewCamera = (
  cells: readonly ScreenCell[],
  current: ScreenCell,
  canvas: Size,
): Viewport =>
  fitRect(
    boundsRect(cellBounds(cells.length > 0 ? cells : [current], current)),
    canvas,
    0,
    OVERVIEW_MAX_SHARE * scanZoom(canvas),
  );

/** The camera for `view` on a canvas of `canvas` size. */
export const levelCamera = (
  view: LevelView,
  cells: readonly ScreenCell[],
  canvas: Size,
): Viewport => {
  switch (view.level) {
    case 'work':
      return workCamera(view.cell, canvas);
    case 'scan':
      return scanCamera(view.scanCentre ?? cellCentre(view.cell), canvas);
    case 'overview':
      return overviewCamera(cells, view.cell, canvas);
  }
};

/**
 * The view one level out or in. Out keeps the current cell centred; in goes to the cell under
 * `at` (a world point: the pointer), or else to the current cell.
 */
export const steppedView = (view: LevelView, step: LevelStep, at: Point | null): LevelView =>
  viewAt(view, stepLevel(view.level, step), step === -1 && at ? cellAt(at) : view.cell);

/** `level` on `cell`. Scan centres the cell. */
export const viewAt = (view: LevelView, level: BoardLevel, cell: ScreenCell): LevelView => ({
  level,
  cell,
  scanCentre: level === 'scan' ? cellCentre(cell) : view.scanCentre,
});

/**
 * The view after the user panned to `viewport` in Scan or Overview: Scan follows the cell at the
 * centre of the canvas. Null in Work, where the camera does not pan.
 */
export const pannedView = (view: LevelView, viewport: Viewport, canvas: Size): LevelView | null => {
  if (view.level === 'work') return null;
  if (view.level === 'overview') return view;
  const centre = {
    x: (canvas.width / 2 - viewport.x) / viewport.zoom,
    y: (canvas.height / 2 - viewport.y) / viewport.zoom,
  };
  return { level: 'scan', cell: cellAt(centre), scanCentre: centre };
};

/** What a wheel event does to the board at a level. */
export type LevelWheelAction =
  /** The browser scrolls the content under the pointer. */
  | { readonly kind: 'content' }
  /** The board takes the event and nothing moves. */
  | { readonly kind: 'none' }
  | { readonly kind: 'pan'; readonly viewport: Viewport }
  /** One level out or in, about `point` (canvas coordinates). */
  | { readonly kind: 'step'; readonly step: LevelStep; readonly point: Point };

/** A wheel stream that also counts a pinch towards its single level step. */
export interface LevelWheelStream extends WheelStream {
  /** Pixel delta of zoom events so far in this stream. */
  readonly pinch: number;
  /** The stream has stepped a level: a pinch or ctrl+wheel steps once. */
  readonly stepped: boolean;
}

export interface LevelWheelResult {
  readonly stream: LevelWheelStream;
  readonly action: LevelWheelAction;
}

/** Pinch delta a gesture needs before it steps a level. */
export const PINCH_STEP_DELTA = 12;

/**
 * Routes one wheel event at a level. A mouse wheel notch steps a level: down out, up in at the
 * pointer; sideways (or shift) pans. Trackpad scrolling pans. A pinch or ctrl/meta+wheel steps
 * one level per stream. Work never pans. Streams that start over the active window's scrollable
 * content scroll it, as `routeWheel` does.
 */
export const routeLevelWheel = (
  stream: LevelWheelStream | null,
  viewport: Viewport,
  input: WheelInput,
  overContent: boolean,
  preference: InputDevicePreference,
  level: BoardLevel,
): LevelWheelResult => {
  const previous = stream && continuesStream(stream, input) ? stream : null;
  const base = nextWheelStream(previous, input, overContent, preference);
  const next: LevelWheelStream = {
    ...base,
    pinch: previous?.pinch ?? 0,
    stepped: previous?.stepped ?? false,
  };
  const zoom = isZoomWheel(input);
  if (next.target === 'content' && !zoom) return { stream: next, action: { kind: 'content' } };

  if (zoom) {
    const pinch = next.pinch + input.deltaY * (input.deltaMode === 0 ? 1 : PINCH_STEP_DELTA);
    if (next.stepped || Math.abs(pinch) < PINCH_STEP_DELTA) {
      return { stream: { ...next, pinch }, action: { kind: 'none' } };
    }
    return {
      stream: { ...next, pinch, stepped: true },
      action: { kind: 'step', step: pinch > 0 ? 1 : -1, point: input.point },
    };
  }

  const sideways = input.shiftKey || input.deltaY === 0;
  if (next.device === 'mouse' && !sideways) {
    return {
      stream: next,
      action: { kind: 'step', step: input.deltaY > 0 ? 1 : -1, point: input.point },
    };
  }
  if (level === 'work') return { stream: next, action: { kind: 'none' } };
  const panned = applyWheel(viewport, input, next.device);
  return { stream: next, action: { kind: 'pan', viewport: { ...panned, zoom: viewport.zoom } } };
};

/** A cell of the minimap. */
export interface MinimapCell {
  readonly cell: ScreenCell;
  readonly current: boolean;
  readonly occupied: boolean;
}

/** The minimap's cells, row by row: the occupied bounds with one cell of margin. */
export const minimapRows = (
  occupied: readonly ScreenCell[],
  current: ScreenCell,
): MinimapCell[][] => {
  const bounds = cellBounds(occupied, current);
  const taken = new Set(occupied.map(cellKey));
  const rows: MinimapCell[][] = [];
  for (let row = bounds.minRow; row <= bounds.maxRow; row += 1) {
    const cells: MinimapCell[] = [];
    for (let col = bounds.minCol; col <= bounds.maxCol; col += 1) {
      const cell = { col, row };
      cells.push({
        cell,
        current: col === current.col && row === current.row,
        occupied: taken.has(cellKey(cell)),
      });
    }
    rows.push(cells);
  }
  return rows;
};

/** Per cell (`cellKey`), the most urgent activity of the agents whose windows are in it. */
export const cellActivities = (
  windows: Iterable<{ readonly rect: Rect; readonly activity: AgentActivity }>,
): ReadonlyMap<string, AgentActivity> => {
  const found = new Map<string, AgentActivity>();
  for (const { rect, activity } of windows) {
    const key = cellKey(cellOf(rect));
    found.set(key, moreUrgent(found.get(key) ?? 'idle', activity));
  }
  return found;
};
