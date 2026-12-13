import type { BoardId, Point, Rect, Size } from '@modelboard/shared';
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
  type Viewport,
} from '../core/viewport.ts';
import type { Animate } from '../ports/animator.ts';
import type { ViewportStorage } from '../ports/viewportStorage.ts';

const SAVE_DELAY_MS = 300;
const GLIDE_MS = 200;

/** The board camera: current viewport, canvas size, and per-board persistence. */
export class ViewportStore {
  viewport = $state<Viewport>(INITIAL_VIEWPORT);
  /** Size of the canvas element in CSS pixels. */
  size = $state<Size>({ width: 0, height: 0 });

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
    this.viewport = this.#storage.load(boardId) ?? { ...this.screenCentre, zoom: 1 };
  }

  /** The user's own move: it ends a glide, and a new zoom forgets where to return to. */
  set(viewport: Viewport): void {
    this.#stopGlide();
    if (viewport.zoom !== this.viewport.zoom) this.#returnTo = null;
    this.viewport = viewport;
    this.#scheduleSave();
  }

  setSize(size: Size): void {
    this.size = size;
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
    if (this.size.width === 0 || this.size.height === 0) return;
    this.set(fitRect(rect, this.size, padding));
  }

  /** Glides to show the window at `rect` as large as is comfortable. */
  zoomToRect(rect: Rect): void {
    if (this.size.width === 0 || this.size.height === 0) return;
    const to = focusViewport(rect, this.size);
    // A glide under way counts as having arrived.
    const from = this.#glide?.to ?? this.viewport;
    if (isSameViewport(from, to)) return;
    this.#returnTo ??= from;
    this.#glideTo(to);
  }

  /** Glides back to where the camera was before zooming to a window. False when nowhere is. */
  returnFromZoom(): boolean {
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
      if (this.#boardId) this.#storage.save(this.#boardId, this.viewport);
    }, SAVE_DELAY_MS);
  }
}
