import {
  defaultItemSize,
  placeNear,
  type Board,
  type BoardItem,
  type CanvasItem,
  isCanvasItem,
  type ItemId,
  type ItemKind,
  type Point,
  type Rect,
  type Size,
  type UpdateBoardItemPatch,
  type WindowSize,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { ChangedFields } from '../core/fieldSet.ts';
import { aloneInFront, topZ } from '../core/windowOrder.ts';
import type { EnqueueOptions, SaveQueue } from '../sync/saveQueue.ts';

type FrameField = 'x' | 'y' | 'width' | 'height' | 'z';

/**
 * One board's items as the user sees them, and the frame changes not yet handed to the queue.
 * Server versions replace an item only when it has no local change waiting to be sent: such an
 * echo is older than what the user sees.
 */
export class BoardItems {
  board = $state<Board | null>(null);
  readonly items = new SvelteMap<ItemId, CanvasItem>();
  readonly maxZ = $derived(topZ([...this.items.values()]));

  readonly #queue: SaveQueue;
  readonly #windowSize: () => WindowSize;
  /** Frame fields changed locally (drag, resize, raise) and not yet handed to the queue. */
  readonly #dirty = new ChangedFields<ItemId, FrameField>();

  constructor(queue: SaveQueue, windowSize: () => WindowSize) {
    this.#queue = queue;
    this.#windowSize = windowSize;
  }

  list(): CanvasItem[] {
    return [...this.items.values()];
  }

  /** Card-only kinds are skipped: the canvas does not show them. */
  applyRemoteItem(item: BoardItem): void {
    if (!isCanvasItem(item) || this.hasLocalChanges(item.id)) return;
    this.items.set(item.id, item);
  }

  applyRemoteDelete(id: ItemId): void {
    if (this.hasLocalChanges(id)) return;
    this.items.delete(id);
  }

  hasLocalChanges(id: ItemId): boolean {
    return this.#dirty.has(id) || this.#queue.isPending(id);
  }

  /** The size of a new window of `kind`, from the `windowSize` setting; notes have their own. */
  newWindowSize(kind: ItemKind): Size {
    return defaultItemSize(kind, this.#windowSize());
  }

  /** The free spot nearest `centre` (world coordinates) for a new window of `size`. */
  freeRectNear(centre: Point, size: Size): Rect {
    return placeNear(centre, size, this.list());
  }

  /** Moves or resizes the window locally; `save` sends what changed. */
  setFrame(item: CanvasItem, rect: Rect): void {
    const id = item.id;
    const changed = (['x', 'y', 'width', 'height'] as const).filter((k) => item[k] !== rect[k]);
    if (changed.length === 0) return;
    this.#dirty.add(id, changed);
    this.items.set(id, { ...item, ...rect, updatedAt: nowTimestamp() });
  }

  /** Raises a window above all others locally; `save` sends it. */
  raise(id: ItemId): void {
    const item = this.items.get(id);
    if (!item) return;
    const windows = this.list();
    if (aloneInFront(windows, id)) return;
    this.#dirty.add(id, ['z']);
    this.items.set(id, { ...item, z: this.maxZ + 1, updatedAt: nowTimestamp() });
  }

  /** Queues the window's locally changed frame fields as one write. */
  save(id: ItemId): void {
    const fields = this.#dirty.take(id);
    const item = this.items.get(id);
    if (fields.length === 0 || !item) return;
    const patch: UpdateBoardItemPatch = {};
    for (const field of fields) patch[field] = item[field];
    this.#queue.enqueue({ kind: 'updateItem', itemId: id, patch });
  }

  /** Removes the window locally with its unsaved frame changes. */
  remove(id: ItemId): void {
    this.items.delete(id);
    this.#dirty.delete(id);
  }

  /** Merges `change` into the item's data locally and queues it. */
  patchData<T extends CanvasItem>(
    item: T,
    change: Partial<T['data']>,
    options?: EnqueueOptions,
  ): void {
    // TypeScript cannot see that the merged data is still `T['data']`.
    const next = { ...item, data: { ...item.data, ...change }, updatedAt: nowTimestamp() } as T;
    this.items.set(item.id, next);
    this.#queue.enqueue({ kind: 'updateItem', itemId: item.id, patch: { data: change } }, options);
  }
}
