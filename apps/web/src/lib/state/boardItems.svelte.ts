import {
  cellAt,
  cellContentRect,
  cellOf,
  defaultItemSize,
  planPlacement,
  placeInScreens,
  type Board,
  type BoardItem,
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
  readonly items = new SvelteMap<ItemId, BoardItem>();
  readonly maxZ = $derived(topZ([...this.items.values()]));

  readonly #queue: SaveQueue;
  readonly #windowSize: () => WindowSize;
  /** Frame fields changed locally (drag, resize, raise) and not yet handed to the queue. */
  readonly #dirty = new ChangedFields<ItemId, FrameField>();

  constructor(queue: SaveQueue, windowSize: () => WindowSize) {
    this.#queue = queue;
    this.#windowSize = windowSize;
  }

  list(): BoardItem[] {
    return [...this.items.values()];
  }

  applyRemoteItem(item: BoardItem): void {
    if (this.hasLocalChanges(item.id)) return;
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

  /** The slot for a new window with no anchor: the first empty screen from the one holding `centre`. */
  freeRectNear(centre: Point): Rect {
    const [rect] = placeInScreens({
      anchor: null,
      windows: this.#slotWindows(),
      preferredCell: cellAt(centre),
      count: 1,
    });
    return rect ?? cellContentRect(cellAt(centre));
  }

  /**
   * The slot for a new window opened by the window at `anchor`. When that slot is split, the
   * existing windows that shrink are resized and saved like any other move.
   */
  placeBeside(anchor: Rect): Rect {
    const from = { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height };
    const plan = planPlacement({
      anchor: from,
      windows: this.#slotWindows(),
      preferredCell: cellOf(from),
      count: 1,
    });
    for (const [id, rect] of plan.resized) {
      const item = this.items.get(id);
      if (!item) continue;
      this.setFrame(item, rect);
      this.save(id);
    }
    return plan.rects[0] ?? from;
  }

  #slotWindows(): { id: ItemId; rect: Rect; z: number }[] {
    return this.list().map((i) => ({
      id: i.id,
      rect: { x: i.x, y: i.y, width: i.width, height: i.height },
      z: i.z,
    }));
  }

  /** Moves or resizes the window locally; `save` sends what changed. */
  setFrame(item: BoardItem, rect: Rect): void {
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
  patchData<T extends BoardItem>(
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
