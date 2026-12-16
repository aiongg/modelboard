import type {
  AgentId,
  Board,
  BoardItem,
  CanvasItem,
  DiffData,
  EntryId,
  FileSelection,
  FileSidebar,
  ItemId,
  ItemKind,
  NoteColor,
  Point,
  Rect,
  Size,
  WindowSize,
  ProjectId,
} from '@modelboard/shared';
import type { SvelteMap } from 'svelte/reactivity';
import { KeyedCache } from '../core/keyedCache.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { SaveQueue, SyncStatus } from '../sync/saveQueue.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import { BoardItems } from './boardItems.svelte.ts';
import { BoardSync, type LoadState } from './boardSync.svelte.ts';
import { ItemWindows, type NearWindow } from './itemWindows.svelte.ts';
import { ProjectChats, type AgentDefaults } from './projectChats.svelte.ts';

export type { AgentDefaults } from './projectChats.svelte.ts';
export type { LoadState } from './boardSync.svelte.ts';

interface BoardDeps {
  readonly gateway: BoardGateway;
  readonly queue: SaveQueue;
  readonly agents: AgentsStore;
  /** The `windowSize` setting, read when an item is made. */
  readonly windowSize: () => WindowSize;
}

/**
 * One project's board items and new chats. Every mutation updates local state first and then
 * queues the write, so the UI never waits for the server. Server versions (snapshots, realtime
 * events) replace local items only when the item has no local change waiting to be sent: such
 * an echo is older than what the user sees.
 *
 * The methods are documented in the parts that do the work: `BoardItems` (the items),
 * `BoardSync` (snapshots, liveness), `ItemWindows` (notes, files, diffs and GitHub items) and
 * `ProjectChats` (new chats, pickups, forks and rewinds).
 */
export class BoardStore {
  readonly projectId: ProjectId;
  readonly items: SvelteMap<ItemId, CanvasItem>;

  readonly #items: BoardItems;
  readonly #sync: BoardSync;
  readonly #windows: ItemWindows;
  readonly #chats: ProjectChats;
  readonly #queue: SaveQueue;

  constructor(projectId: ProjectId, deps: BoardDeps) {
    const { gateway, queue, agents } = deps;
    const items = new BoardItems(queue, deps.windowSize);
    const chats = new ProjectChats({ projectId, queue, agents });
    this.projectId = projectId;
    this.items = items.items;
    this.#items = items;
    this.#chats = chats;
    this.#queue = queue;
    this.#sync = new BoardSync({
      projectId,
      gateway,
      agents,
      items,
      restorePickups: () => {
        chats.restorePickups();
      },
    });
    this.#windows = new ItemWindows(queue, items);
  }

  get board(): Board | null {
    return this.#items.board;
  }
  get loadState(): LoadState {
    return this.#sync.loadState;
  }
  /** Its stream is open and a snapshot fetched since then has arrived (`BoardSync.live`). */
  get live(): boolean {
    return this.#sync.live;
  }

  // Snapshots and realtime events
  load(): Promise<void> {
    return this.#sync.load();
  }
  streamOpened(): void {
    this.#sync.streamOpened();
  }
  streamClosed(): void {
    this.#sync.streamClosed();
  }
  ensureLoaded(): void {
    this.#sync.ensureLoaded();
  }
  applyRemoteItem(item: BoardItem): void {
    this.#items.applyRemoteItem(item);
  }
  applyRemoteDelete(id: ItemId): void {
    this.#items.applyRemoteDelete(id);
  }

  // Notes, files, diffs and GitHub items
  newWindowSize(kind: ItemKind): Size {
    return this.#items.newWindowSize(kind);
  }
  freeRectNear(centre: Point, size: Size): Rect {
    return this.#items.freeRectNear(centre, size);
  }
  createNote(centre: Point): ItemId | null {
    return this.#windows.createNote(centre);
  }
  createFile(centre: Point): ItemId | null {
    return this.#windows.createFile(centre);
  }
  createDiff(centre: Point): ItemId | null {
    return this.#windows.createDiff(centre);
  }
  openDiffWindow(path: string, near: NearWindow): ItemId | null {
    return this.#windows.openDiffWindow(path, near);
  }
  setDiffData(id: ItemId, change: Partial<DiffData>): void {
    this.#windows.setDiffData(id, change);
  }
  createFileAt(rect: Rect, path: string): ItemId | null {
    return this.#windows.createFileAt(rect, path);
  }
  openFile(path: string, line: number | null, near: NearWindow): ItemId | null {
    return this.#windows.openFile(path, line, near);
  }
  openFileWindow(path: string, line: number | null, near: NearWindow): ItemId | null {
    return this.#windows.openFileWindow(path, line, near);
  }
  navigateFile(id: ItemId, path: string, line: number | null = null): void {
    this.#windows.navigateFile(id, path, line);
  }
  setFileSidebar(id: ItemId, sidebar: FileSidebar): void {
    this.#windows.setFileSidebar(id, sidebar);
  }
  setFileFit(id: ItemId, fit: boolean): void {
    this.#windows.setFileFit(id, fit);
  }
  setFileSelection(id: ItemId, selection: FileSelection | null): void {
    this.#windows.setFileSelection(id, selection);
  }
  editNoteText(id: ItemId, text: string): void {
    this.#windows.editNoteText(id, text);
  }
  setNoteColor(id: ItemId, color: NoteColor): void {
    this.#windows.setNoteColor(id, color);
  }
  setGithubTitle(id: ItemId, title: string): void {
    this.#windows.setGithubTitle(id, title);
  }
  setGithubItems(id: ItemId, items: number[]): void {
    this.#windows.setGithubItems(id, items);
  }
  commitText(id: ItemId): void {
    this.#windows.commitText(id);
  }
  deleteItem(id: ItemId): void {
    if (!this.#items.items.has(id)) return;
    this.#items.remove(id);
    this.#queue.enqueue({ kind: 'deleteItem', itemId: id });
  }

  // Chats
  createChat(defaults: AgentDefaults): AgentId {
    return this.#chats.createChat(defaults);
  }
  pickUp(fromAgentId: AgentId): AgentId | null {
    return this.#chats.pickUp(fromAgentId);
  }
  fork(fromAgentId: AgentId, entryId: EntryId): AgentId | null {
    return this.#chats.fork(fromAgentId, entryId);
  }
  rewind(agentId: AgentId, entryId: EntryId): boolean {
    return this.#chats.rewind(agentId, entryId);
  }
}

/** One cached `BoardStore` per project, so switching tabs shows a board at once. */
export class BoardStores {
  syncStatus = $state<SyncStatus>({ state: 'idle', pending: 0, lastError: null });

  readonly #deps: BoardDeps;
  // Not reactive: pages look stores up while rendering, where creating one must not count as
  // a state change.
  readonly #stores: KeyedCache<ProjectId, BoardStore>;
  readonly #unsubscribe: () => void;

  constructor(deps: BoardDeps) {
    this.#deps = deps;
    this.#stores = new KeyedCache((id) => new BoardStore(id, deps));
    // Snapshots skip items with unsent writes, and writes restored from a previous page have no
    // local item to show meanwhile: reload once they are through.
    let restored = deps.queue.status.pending > 0;
    this.#unsubscribe = deps.queue.subscribe((status) => {
      this.syncStatus = status;
      if (restored && status.pending === 0) {
        restored = false;
        for (const store of this.#stores.values()) void store.load();
      }
    });
  }

  get(projectId: ProjectId): BoardStore {
    return this.#stores.get(projectId);
  }

  /** Fetches every loaded board again, e.g. after the server refused a write. */
  reloadAll(): void {
    for (const store of this.#stores.values()) {
      if (store.board) void store.load();
    }
  }

  /** Sends debounced edits now, e.g. before the page is hidden. */
  flushPending(): void {
    this.#deps.queue.flushAll();
  }

  dispose(): void {
    this.#unsubscribe();
  }
}
