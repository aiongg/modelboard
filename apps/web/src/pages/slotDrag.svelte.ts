import {
  SCREEN_GAP,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  type ItemId,
  type Point,
  type Rect,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { rectOf } from '../lib/core/boardUndo.ts';
import { edgeStep, slotDropAt, type SlotDrop } from '../lib/core/slotLayout.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';

/** How long a drag rests at the canvas edge in Work before the neighbouring cell comes in. */
const EDGE_HOLD_MS = 600;

interface SlotDragCamera {
  /** The drag may move to the neighbouring cell at the canvas edge (Work). */
  readonly edgeMoves: () => boolean;
  /** A world point on the canvas, in canvas-relative screen pixels, and the canvas size. */
  readonly toCanvas: (world: Point) => Point;
  readonly canvasSize: () => { width: number; height: number };
  readonly moveCell: (cols: number, rows: number) => boolean;
}

interface Motion {
  /** Pointer movement since the press, in world units. */
  readonly delta: Point;
  /** How far the camera moved to neighbouring cells during the drag, in world units. */
  readonly shift: Point;
  readonly drop: SlotDrop<ItemId> | null;
}

/**
 * Large screens: a window dragged by its header, card or tab follows the pointer, shows where it
 * would land (`slotDropAt`), and is placed there on release as one undo step. Released elsewhere,
 * it goes back.
 */
export class SlotDrag {
  /** The window being dragged; apart from `#motion`, so what reads it doesn't rerun on each move. */
  #id = $state<ItemId | null>(null);
  #motion = $state.raw<Motion | null>(null);
  /** The pointer as the drag reported it, before the camera's shift. */
  #pointer: Point | null = null;
  #holes = new SvelteMap<string, Rect[]>();
  #edgeTimer: ReturnType<typeof setTimeout> | undefined;
  #edge: Point | null = null;
  #cancelled = false;

  readonly #board: () => BoardStore;
  readonly #camera: SlotDragCamera;

  constructor(board: () => BoardStore, camera: SlotDragCamera) {
    this.#board = board;
    this.#camera = camera;
  }

  /** The drop the dragged window would make now. */
  get drop(): SlotDrop<ItemId> | null {
    return this.#motion?.drop ?? null;
  }

  /** The window being dragged. */
  get id(): ItemId | null {
    return this.#id;
  }

  /** Where the dragged window is drawn: its rect moved with the pointer. */
  liftedRect(id: ItemId, rect: Rect): Rect | null {
    if (this.#id !== id) return null;
    const s = this.#motion;
    if (!s) return null;
    return {
      ...rectOf(rect),
      x: rect.x + s.delta.x + s.shift.x,
      y: rect.y + s.delta.y + s.shift.y,
    };
  }

  /** The pointer of window `id`'s drag is at `world`, `delta` from the press. */
  move(id: ItemId, world: Point, delta: Point): void {
    if (this.#id !== id) {
      this.#stop();
      this.#cancelled = false;
      this.#id = id;
    }
    this.#pointer = world;
    const shift = this.#motion?.shift ?? { x: 0, y: 0 };
    this.#motion = { delta, shift, drop: this.#dropAt(id, shift) };
    this.#watchEdge();
  }

  /** The drag goes on, but its release drops nothing. */
  cancel(): void {
    this.#cancelled = true;
    const s = this.#motion;
    if (s) this.#motion = { ...s, drop: null };
  }

  /** The drag ends; on `release`, places the window. True when it was placed. */
  end(id: ItemId, release: boolean): boolean {
    const s = this.#motion;
    const drop =
      this.#id === id && s && release && !this.#cancelled ? this.#dropAt(id, s.shift) : null;
    this.#stop();
    if (!drop) return false;
    this.#board().applyLayout(drop.changes, 'move');
    return true;
  }

  dispose(): void {
    this.#stop();
  }

  #stop(): void {
    clearTimeout(this.#edgeTimer);
    this.#edge = null;
    this.#id = null;
    this.#motion = null;
    this.#pointer = null;
    this.#holes = new SvelteMap();
  }

  #dropAt(id: ItemId, shift: Point): SlotDrop<ItemId> | null {
    if (this.#cancelled || !this.#pointer) return null;
    const windows = [...this.#board().items.values()].map((i) => ({
      id: i.id,
      rect: rectOf(i),
      z: i.z,
    }));
    const point = { x: this.#pointer.x + shift.x, y: this.#pointer.y + shift.y };
    return slotDropAt(windows, id, point, this.#holes);
  }

  /** At the canvas edge in Work, the neighbouring cell comes in after a short rest. */
  #watchEdge(): void {
    const s = this.#motion;
    const step =
      s && this.#pointer && this.#camera.edgeMoves()
        ? edgeStep(
            this.#camera.toCanvas({
              x: this.#pointer.x + s.shift.x,
              y: this.#pointer.y + s.shift.y,
            }),
            this.#camera.canvasSize(),
          )
        : null;
    if (step && this.#edge && step.x === this.#edge.x && step.y === this.#edge.y) return;
    clearTimeout(this.#edgeTimer);
    this.#edge = step;
    if (!step) return;
    this.#edgeTimer = setTimeout(() => {
      const now = this.#motion;
      const id = this.#id;
      this.#edge = null;
      if (!now || id === null || !this.#camera.moveCell(step.x, step.y)) return;
      const shift = {
        x: now.shift.x + step.x * (SCREEN_WIDTH + SCREEN_GAP),
        y: now.shift.y + step.y * (SCREEN_HEIGHT + SCREEN_GAP),
      };
      this.#motion = { ...now, shift, drop: this.#dropAt(id, shift) };
      this.#watchEdge();
    }, EDGE_HOLD_MS);
  }
}
