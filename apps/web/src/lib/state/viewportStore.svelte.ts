import {
  cellAt,
  cellOf,
  type BoardId,
  type Point,
  type Rect,
  type ScreenCell,
  type Size,
} from '@modelboard/shared';
import { untrack } from 'svelte';
import {
  levelCamera,
  pannedView,
  steppedView,
  viewAt,
  type BoardLevel,
  type LevelStep,
  type LevelView,
} from '../core/boardLevels.ts';
import {
  centreOf,
  fitRect,
  focusViewport,
  glideViewport,
  INITIAL_VIEWPORT,
  isSameViewport,
  visibleWorldRect,
  zoomAt,
  zoomTo,
  ZOOM_STEP,
  screenToWorld,
  type Viewport,
} from '../core/viewport.ts';
import type { Animate } from '../ports/animator.ts';
import type { ViewportStorage } from '../ports/viewportStorage.ts';

const SAVE_DELAY_MS = 300;
const GLIDE_MS = 200;

const START_VIEW: LevelView = { level: 'work', cell: { col: 0, row: 0 }, scanCentre: null };

/**
 * The board camera: current viewport, canvas size, and per-board persistence. Small screens pan
 * and zoom freely. Large screens turn on levels (`useLevels`): the camera then shows the level
 * view, and every move goes through it.
 */
export class ViewportStore {
  viewport = $state<Viewport>(INITIAL_VIEWPORT);
  /** Size of the canvas element in CSS pixels. */
  size = $state<Size>({ width: 0, height: 0 });
  /** Large screens' level, cell and Scan centre. Kept on small screens too, unused. */
  view = $state<LevelView>(START_VIEW);
  /** The camera shows levels (large screens). */
  levelsOn = $state(false);

  readonly level: BoardLevel = $derived(this.view.level);
  readonly cell: ScreenCell = $derived(this.view.cell);

  readonly zoom = $derived(this.viewport.zoom);
  /** Centre of the canvas, in canvas-relative screen coordinates. */
  readonly screenCentre: Point = $derived({ x: this.size.width / 2, y: this.size.height / 2 });
  /** World point currently shown at the centre of the canvas. */
  readonly worldCentre: Point = $derived(centreOf(visibleWorldRect(this.viewport, this.size)));

  readonly #storage: ViewportStorage;
  #boardId: BoardId | null = null;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;

  readonly #animate: Animate;
  #glide: { readonly to: Viewport; readonly stop: () => void } | null = null;
  /** Where the camera was before the first zoom to a window, until the user changes the zoom. */
  #returnTo: Viewport | null = null;
  /** The cells holding windows, for Overview; set while levels are on. */
  #occupied: () => readonly ScreenCell[] = () => [];

  constructor(storage: ViewportStorage, animate: Animate) {
    this.#storage = storage;
    this.#animate = animate;
  }

  /**
   * Switches to a board and restores the viewport last used for it on this device, or puts the
   * world origin in the middle of the canvas at 100 %.
   */
  showBoard(boardId: BoardId): void {
    if (this.#boardId === boardId) return;
    this.#boardId = boardId;
    this.#stopGlide();
    this.#returnTo = null;
    const saved = this.#storage.load(boardId);
    this.viewport = saved?.viewport ?? { ...this.screenCentre, zoom: 1 };
    // A board last seen without levels opens in Work on the cell that was in the middle.
    this.view = saved?.levels ?? {
      ...START_VIEW,
      cell: saved ? cellAt(this.worldCentre) : START_VIEW.cell,
    };
    this.#fitLevel();
  }

  /**
   * Turns levels on with the cells that hold windows (read when Overview is fitted), or off
   * with null. Turning them on moves the camera to the level view.
   */
  useLevels(occupied: (() => readonly ScreenCell[]) | null): void {
    const wasOn = untrack(() => this.levelsOn);
    this.levelsOn = occupied !== null;
    if (occupied) this.#occupied = occupied;
    if (occupied && !wasOn) {
      this.#stopGlide();
      this.#fitLevel();
    }
  }

  /**
   * The user's own move: it ends a glide, and a new zoom forgets where to return to. With levels
   * on, only Scan and Overview pan, at their own zoom; Work stays put.
   */
  set(viewport: Viewport): void {
    if (this.levelsOn) {
      // A pan during a glide applies to where the glide was going, at that level's zoom.
      const base = this.#glide?.to ?? this.viewport;
      const panned = {
        x: base.x + viewport.x - this.viewport.x,
        y: base.y + viewport.y - this.viewport.y,
        zoom: base.zoom,
      };
      const view = pannedView(this.view, panned, this.size);
      if (!view) return;
      this.#stopGlide();
      this.view = view;
      this.viewport = panned;
      this.#scheduleSave();
      return;
    }
    this.#stopGlide();
    if (viewport.zoom !== this.viewport.zoom) this.#returnTo = null;
    this.viewport = viewport;
    this.#scheduleSave();
  }

  setSize(size: Size): void {
    this.size = size;
    if (!untrack(() => this.levelsOn)) return;
    this.#stopGlide();
    this.#fitLevel();
  }

  /** Glides to `level`, keeping the current cell. */
  setLevel(level: BoardLevel): void {
    this.#glideToView(viewAt(this.view, level, this.view.cell));
  }

  /**
   * One level out (1) or in (-1). Out keeps the current cell centred; in goes to the cell under
   * `point` (canvas coordinates), or the current one.
   */
  stepLevel(step: LevelStep, point: Point | null = null): void {
    // A glide under way counts as having arrived, so quick steps add up.
    const at = point && screenToWorld(this.viewport, point);
    this.#glideToView(steppedView(this.view, step, at));
  }

  /** Glides to Work on `cell`. */
  workOn(cell: ScreenCell): void {
    this.#glideToView(viewAt(this.view, 'work', cell));
  }

  /** Work: glides to the neighbouring cell `cols` across and `rows` down. False in other levels. */
  moveCell(cols: number, rows: number): boolean {
    if (!this.levelsOn || this.view.level !== 'work') return false;
    const { col, row } = this.view.cell;
    this.workOn({ col: col + cols, row: row + rows });
    return true;
  }

  /** Brings a window into view: Work on its cell with levels on, else centred at this zoom. */
  reveal(rect: Rect): void {
    if (this.levelsOn) this.workOn(cellOf(rect));
    else this.centreOn(centreOf(rect));
  }

  /** Pans so `point` (world coordinates) is at the centre of the canvas, keeping the zoom. */
  centreOn(point: Point): void {
    const { zoom } = this.viewport;
    this.set({
      x: this.screenCentre.x - point.x * zoom,
      y: this.screenCentre.y - point.y * zoom,
      zoom,
    });
  }

  /** Pans and zooms out as needed to show all of `rect` (world coordinates). */
  fitTo(rect: Rect, padding: number): void {
    if (this.levelsOn) {
      this.setLevel('overview');
      return;
    }
    if (this.size.width === 0 || this.size.height === 0) return;
    this.set(fitRect(rect, this.size, padding));
  }

  /**
   * Glides to show the window at `rect` as large as is comfortable; with levels on, to Work on its
   * cell.
   */
  zoomToRect(rect: Rect): void {
    if (this.levelsOn) {
      this.workOn(cellOf(rect));
      return;
    }
    if (this.size.width === 0 || this.size.height === 0) return;
    const to = focusViewport(rect, this.size);
    // A glide under way counts as having arrived.
    const from = this.#glide?.to ?? this.viewport;
    if (isSameViewport(from, to)) return;
    this.#returnTo ??= from;
    this.#glideTo(to);
  }

  /**
   * Glides back to where the camera was before zooming to a window; with levels on, one level
   * out. False when there is nowhere to go.
   */
  returnFromZoom(): boolean {
    if (this.levelsOn) {
      if (this.view.level === 'overview') return false;
      this.stepLevel(1);
      return true;
    }
    const to = this.#returnTo;
    if (!to) return false;
    this.#returnTo = null;
    this.#glideTo(to);
    return true;
  }

  zoomIn(): void {
    this.set(zoomAt(this.viewport, this.screenCentre, ZOOM_STEP));
  }

  zoomOut(): void {
    this.set(zoomAt(this.viewport, this.screenCentre, 1 / ZOOM_STEP));
  }

  resetZoom(): void {
    this.set(zoomTo(this.viewport, this.screenCentre, 1));
  }

  /** Shows `view` at once, without a glide; nothing until the canvas has a size. */
  #fitLevel(): void {
    // Callers may run in an effect (mount, resize), which must not come to depend on the board.
    untrack(() => {
      if (!this.levelsOn || this.size.width === 0 || this.size.height === 0) return;
      this.viewport = levelCamera(this.view, this.#occupied(), this.size);
    });
  }

  #glideToView(view: LevelView): void {
    this.view = view;
    this.#scheduleSave();
    untrack(() => {
      if (!this.levelsOn || this.size.width === 0 || this.size.height === 0) return;
      const to = levelCamera(view, this.#occupied(), this.size);
      if (isSameViewport(this.#glide?.to ?? this.viewport, to)) return;
      this.#glideTo(to);
    });
  }

  #glideTo(to: Viewport): void {
    this.#stopGlide();
    const from = this.viewport;
    const run = { arrived: false };
    const stop = this.#animate(GLIDE_MS, (progress) => {
      this.viewport = glideViewport(from, to, progress);
      this.#scheduleSave();
      if (progress < 1) return;
      run.arrived = true;
      this.#glide = null;
    });
    if (!run.arrived) this.#glide = { to, stop };
  }

  #stopGlide(): void {
    this.#glide?.stop();
    this.#glide = null;
  }

  #scheduleSave(): void {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => {
      if (this.#boardId) {
        this.#storage.save(this.#boardId, { viewport: this.viewport, levels: this.view });
      }
    }, SAVE_DELAY_MS);
  }
}
