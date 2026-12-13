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
  type WindowSize,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import type { EnqueueOptions, SaveQueue } from '../sync/saveQueue.ts';

/**
 * One board's items as the user sees them. Server versions replace an item only when it has no
 * local change waiting to be sent: such an echo is older than what the user sees.
 */
export class BoardItems {
  board = $state<Board | null>(null);
  readonly items = new SvelteMap<ItemId, CanvasItem>();
  readonly maxZ = $derived(Math.max(0, ...[...this.items.values()].map((i) => i.z)));

  readonly #queue: SaveQueue;
  readonly #windowSize: () => WindowSize;

  constructor(queue: SaveQueue, windowSize: () => WindowSize) {
    this.#queue = queue;
    this.#windowSize = windowSize;
  }

  list(): CanvasItem[] {
    return [...this.items.values()];
  }

  /** Card-only kinds are skipped: tasks keep those. */
  applyRemoteItem(item: BoardItem): void {
    if (!isCanvasItem(item) || this.hasLocalChanges(item.id)) return;
    this.items.set(item.id, item);
  }

  applyRemoteDelete(id: ItemId): void {
    if (this.hasLocalChanges(id)) return;
    this.items.delete(id);
  }

  hasLocalChanges(id: ItemId): boolean {
    return this.#queue.isPending(id);
  }

  /** The size of a new window of `kind`, from the `windowSize` setting; notes have their own. */
  newWindowSize(kind: ItemKind): Size {
    return defaultItemSize(kind, this.#windowSize());
  }

  /** The free spot nearest `centre` (world coordinates) for a new window of `size`. */
  freeRectNear(centre: Point, size: Size): Rect {
    return placeNear(centre, size, this.list());
  }

  /** Removes the item locally. */
  remove(id: ItemId): void {
    this.items.delete(id);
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
