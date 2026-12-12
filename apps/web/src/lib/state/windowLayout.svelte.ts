import {
  arrangeIntoScreens,
  boundsOf,
  ITEM_KIND_SPECS,
  ITEM_MAX_SIZE,
  reflowLayout,
  tidyLayout,
  type BoardItem,
  type ItemId,
  type Rect,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import {
  gestureUndoKind,
  pushUndo,
  recreateInput,
  rectOf,
  sameRect,
  undoTopOf,
  type UndoAction,
  type UndoEntry,
  type UndoTop,
} from '../core/boardUndo.ts';
import { windowWidthForViewer } from '../core/fitWidth.ts';
import { closeFill } from '../core/slotLayout.ts';
import type { SaveQueue } from '../sync/saveQueue.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import type { AgentWindows } from './agentWindows.svelte.ts';
import type { BoardItems } from './boardItems.svelte.ts';

interface WindowLayoutDeps {
  readonly queue: SaveQueue;
  readonly agents: AgentsStore;
  readonly items: BoardItems;
  readonly agentWindows: AgentWindows;
}

let undoSerial = 0;

/**
 * Where a board's windows are: moves, resizes, raises, Tidy and Arrange, closing, and the undo
 * of the user's own window actions.
 */
export class WindowLayout {
  /** The user's own window actions on this board, oldest first; agents' and remote ones never. */
  #undoStack = $state.raw<readonly UndoEntry[]>([]);
  readonly canUndo = $derived(this.#undoStack.length > 0);
  readonly undoTop: UndoTop | null = $derived(undoTopOf(this.#undoStack));

  readonly #deps: WindowLayoutDeps;
  /** Where each window being moved or resized was when the gesture began; `commit` ends it. */
  readonly #gestures = new SvelteMap<ItemId, Rect>();

  constructor(deps: WindowLayoutDeps) {
    this.#deps = deps;
  }

  /** Moves or resizes a window locally; `commit` saves it and ends the gesture. */
  setRect(id: ItemId, rect: Rect): void {
    const item = this.#deps.items.items.get(id);
    if (!item) return;
    if (!this.#gestures.has(id)) this.#gestures.set(id, rectOf(item));
    this.#deps.items.setFrame(item, rect);
  }

  /** Cleans up the windows where they are (see `tidyLayout`) and saves each changed one. */
  tidy(): void {
    const rects = tidyLayout(
      this.#deps.items.list().map((item) => ({
        id: item.id,
        rect: item,
        minSize: ITEM_KIND_SPECS[item.kind].minSize,
      })),
    );
    const previous = this.#applyRects(rects);
    if (previous) this.#record({ kind: 'tidy', rects: previous });
  }

  /**
   * Rearranges every window by agent family, wrapping to about `aspect` (width over height), and
   * saves each moved one. Returns the arranged bounds; null if nothing moved.
   */
  reflow(aspect: number): Rect | null {
    const items = this.#deps.items.list();
    const positions = reflowLayout(
      items,
      (agentId) => this.#deps.agents.get(agentId)?.parentAgentId ?? null,
      aspect,
    );
    const rects = new SvelteMap(
      items.map((item) => [item.id, { ...item, ...positions.get(item.id) }]),
    );
    const bounds = boundsOf(rects.values());
    const previous = this.#applyRects(rects);
    if (!previous) return null;
    this.#record({ kind: 'arrange', rects: previous });
    return bounds;
  }

  /**
   * Lays the windows out in screens (see `arrangeIntoScreens`) and saves each changed one, as
   * one undo step.
   */
  arrangeIntoScreens(): void {
    const rects = arrangeIntoScreens(
      this.#deps.items.list().map((item) => ({ id: item.id, rect: rectOf(item), z: item.z })),
    );
    const previous = this.#applyRects(rects);
    if (previous) this.#record({ kind: 'screens', rects: previous });
  }

  /**
   * Moves and resizes several windows as one undo step of `kind`, saving each changed one; a
   * change with a `z` also raises that window in front.
   */
  applyLayout(
    changes: ReadonlyMap<ItemId, Rect & { readonly z?: number }>,
    kind: 'move' | 'resize' | 'layout',
  ): void {
    for (const [id, change] of changes) if (change.z !== undefined) this.#deps.items.raise(id);
    const previous = this.#applyRects(changes);
    for (const id of changes.keys()) this.#deps.items.save(id);
    if (previous) this.#record({ kind, rects: previous });
  }

  /** Raises a window above all others locally; `commit` saves it. */
  bringToFront(id: ItemId): void {
    this.#deps.items.raise(id);
  }

  /**
   * Saves the window's moved, resized or raised frame in one request. A move or resize since the
   * last commit is one undo step.
   */
  commit(id: ItemId): void {
    const start = this.#gestures.get(id);
    this.#gestures.delete(id);
    const item = this.#deps.items.items.get(id);
    if (start && item) {
      const kind = gestureUndoKind(start, item);
      if (kind) this.#record({ kind, rects: new SvelteMap([[id, start]]) });
    }
    this.#deps.items.save(id);
  }

  /** Widens or narrows a file window so its viewer, now `viewer` px wide, is `target` px wide. */
  fitFileWidth(id: ItemId, target: number, viewer: number): void {
    const item = this.#deps.items.items.get(id);
    if (item?.kind !== 'file') return;
    const width = windowWidthForViewer(
      item.width,
      viewer,
      target,
      ITEM_KIND_SPECS.file.minSize.width,
      ITEM_MAX_SIZE,
    );
    this.setRect(id, { x: item.x, y: item.y, width, height: item.height });
    this.commit(id);
  }

  /**
   * Removes the window; for an agent, the server stops the agent and keeps its record. `undoable:
   * false` keeps it out of the undo stack, for a window that only stood for unfinished work.
   * `fill`: the neighbours grow into the slot it leaves (`closeFill`), in the same undo step.
   */
  deleteItem(
    id: ItemId,
    { undoable = true, fill = false }: { undoable?: boolean; fill?: boolean } = {},
  ): void {
    const { items } = this.#deps;
    const item = items.items.get(id);
    if (!item) return;
    const grown = fill
      ? closeFill(
          items.list().map((i) => ({ id: i.id, rect: rectOf(i), z: i.z })),
          id,
        )
      : null;
    items.remove(id);
    this.#gestures.delete(id);
    this.#deps.queue.enqueue({ kind: 'deleteItem', itemId: id });
    const rects = grown && grown.size > 0 ? this.#applyRects(grown) : null;
    if (undoable) this.#record({ kind: 'close', item, rects });
  }

  /**
   * Reverts the user's last recorded window action on this board: windows moved, resized, tidied
   * or arranged go back where they were (those since closed are skipped), and a closed window
   * comes back where it was, its neighbours shrinking back out of its slot. An undo is not itself
   * recorded.
   */
  undo(): void {
    const entry = this.#undoStack.at(-1);
    if (!entry) return;
    this.#undoStack = this.#undoStack.slice(0, -1);
    if (entry.kind !== 'close') {
      this.#applyRects(entry.rects);
      return;
    }
    if (entry.rects) this.#applyRects(entry.rects);
    this.#reopen(entry.item);
  }

  /** Moves and resizes the given windows, saving each one; returns the rects of those that changed. */
  #applyRects(rects: ReadonlyMap<ItemId, Rect>): Map<ItemId, Rect> | null {
    const { items } = this.#deps;
    const previous = new SvelteMap<ItemId, Rect>();
    for (const [id, to] of rects) {
      const item = items.items.get(id);
      if (!item || sameRect(item, to)) continue;
      previous.set(id, rectOf(item));
      items.setFrame(item, rectOf(to));
      items.save(id);
    }
    return previous.size === 0 ? null : previous;
  }

  #record(action: UndoAction): void {
    undoSerial += 1;
    this.#undoStack = pushUndo(this.#undoStack, { ...action, id: undoSerial });
  }

  /**
   * Puts a closed window back with its id, in front. The server deleted it, so windows other
   * than chats are created again from the copy kept at closing, with any text not yet saved;
   * an agent's window opens again. Either write waits behind the close in the item's queue.
   */
  #reopen(closed: BoardItem): void {
    const { items } = this.#deps;
    const board = items.board;
    if (!board || items.items.has(closed.id)) return;
    if (closed.kind === 'agent') {
      if (this.#deps.agents.get(closed.data.agentId)) {
        this.#deps.agentWindows.reopenAgent(closed.data.agentId, rectOf(closed), closed.id);
      }
      return;
    }
    const item = { ...closed, z: items.maxZ + 1, updatedAt: nowTimestamp() };
    items.items.set(item.id, item);
    this.#deps.queue.enqueue({
      kind: 'createItem',
      itemId: item.id,
      boardId: board.id,
      input: recreateInput(item),
    });
  }
}
