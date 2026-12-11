import type { BoardId, Point, Rect, Size } from '@modelboard/shared';
import {
  centreOf,
  fitRect,
  INITIAL_VIEWPORT,
  visibleWorldRect,
  zoomAt,
  zoomTo,
  ZOOM_STEP,
  type Viewport,
} from '../core/viewport.ts';
import type { ViewportStorage } from '../ports/viewportStorage.ts';

const SAVE_DELAY_MS = 300;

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

  constructor(storage: ViewportStorage) {
    this.#storage = storage;
  }

  /**
   * Switches to a board and restores the viewport last used for it on this device, or puts the
   * world origin in the middle of the canvas at 100 %.
   */
  showBoard(boardId: BoardId): void {
    if (this.#boardId === boardId) return;
    this.#boardId = boardId;
    this.viewport = this.#storage.load(boardId) ?? { ...this.screenCentre, zoom: 1 };
  }

  set(viewport: Viewport): void {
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

  zoomIn(): void {
    this.set(zoomAt(this.viewport, this.screenCentre, ZOOM_STEP));
  }

  zoomOut(): void {
    this.set(zoomAt(this.viewport, this.screenCentre, 1 / ZOOM_STEP));
  }

  resetZoom(): void {
    this.set(zoomTo(this.viewport, this.screenCentre, 1));
  }

  #scheduleSave(): void {
    clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => {
      if (this.#boardId) this.#storage.save(this.#boardId, this.viewport);
    }, SAVE_DELAY_MS);
  }
}
