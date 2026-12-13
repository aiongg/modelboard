import type { Rect } from '@modelboard/shared';

/** How long an opening waits for its view to show before the zoom is dropped. */
export const ZOOM_HANDOFF_MS = 1500;

/** The zoom between a board tile and the task view: 200 ms, skipped under reduced motion. */
export const ZOOM_MS = 200;

/**
 * Hands the zoom between the board and a task or chat view across the route change. The board
 * records the tile a view opens from (`open`); the view takes it once when it shows (`take`)
 * and zooms in from it. The shell notes which view showed last (`viewed`); the board takes that
 * when it shows again (`takeReturn`) and zooms out to its tile. Keys are `navKey`s
 * (`task:<id>`, `chat:<id>`).
 */
export class ZoomHandoff {
  readonly #now: () => number;
  #opening: { readonly key: string; readonly from: Rect; readonly at: number } | null = null;
  #lastView: string | null = null;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The view `key` is about to open from the tile at `from` (viewport px). */
  open(key: string, from: Rect): void {
    this.#opening = { key, from, at: this.#now() };
  }

  /** Where the view `key` opens from, once; null if it was not opened from a tile just now. */
  take(key: string): Rect | null {
    const opening = this.#opening;
    if (opening?.key !== key) return null;
    this.#opening = null;
    return this.#now() - opening.at <= ZOOM_HANDOFF_MS ? opening.from : null;
  }

  /** The view on screen: a task or chat, or null for any other page but the board. */
  viewed(key: string | null): void {
    this.#lastView = key;
  }

  /** The view shown before the board, once. */
  takeReturn(): string | null {
    const key = this.#lastView;
    this.#lastView = null;
    return key;
  }
}

/** Insets that clip `container` down to `rect` (both in viewport px), never negative. */
export const clipInsets = (
  container: Rect,
  rect: Rect,
): { top: number; right: number; bottom: number; left: number } => ({
  top: Math.max(0, rect.y - container.y),
  right: Math.max(0, container.x + container.width - (rect.x + rect.width)),
  bottom: Math.max(0, container.y + container.height - (rect.y + rect.height)),
  left: Math.max(0, rect.x - container.x),
});
