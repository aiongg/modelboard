import type {
  Agent,
  AgentId,
  Board,
  BoardItem,
  ClosedChat,
  DiffData,
  FileSelection,
  FileSidebar,
  ItemId,
  ItemKind,
  NoteColor,
  Point,
  Rect,
  Size,
  WindowSize,
  WorkspaceId,
} from '@modelboard/shared';
import type { SvelteMap } from 'svelte/reactivity';
import type { UndoTop } from '../core/boardUndo.ts';
import { KeyedCache } from '../core/keyedCache.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { SaveQueue, SyncStatus } from '../sync/saveQueue.ts';
import { AgentWindows, type AgentDefaults } from './agentWindows.svelte.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import { BoardItems } from './boardItems.svelte.ts';
import { BoardSync, type LoadState } from './boardSync.svelte.ts';
import { ItemWindows, type NearWindow } from './itemWindows.svelte.ts';
import { WindowLayout } from './windowLayout.svelte.ts';

export type { UndoKind, UndoTop } from '../core/boardUndo.ts';
export type { AgentDefaults } from './agentWindows.svelte.ts';
export type { LoadState } from './boardSync.svelte.ts';

interface BoardDeps {
  readonly gateway: BoardGateway;
  readonly queue: SaveQueue;
  readonly agents: AgentsStore;
  /** The `windowSize` setting, read when a window opens. */
  readonly windowSize: () => WindowSize;
}

/**
 * One workspace's board and its windows. Every mutation updates local state first and then
 * queues the write, so the UI never waits for the server. Server versions (snapshots, realtime
 * events) replace local items only when the item has no local change waiting to be sent: such
 * an echo is older than what the user sees.
 *
 * The methods are documented in the parts that do the work: `BoardItems` (the items and their
 * unsaved frames), `BoardSync` (snapshots, liveness), `ItemWindows` (note, file, diff and GitHub
 * windows), `AgentWindows` (chats and their windows) and `WindowLayout` (moves, slot layouts,
 * Tidy, Arrange, closing, undo).
 */
export class BoardStore {
  readonly workspaceId: WorkspaceId;
  readonly items: SvelteMap<ItemId, BoardItem>;

  readonly #items: BoardItems;
  readonly #sync: BoardSync;
  readonly #windows: ItemWindows;
  readonly #agentWindows: AgentWindows;
  readonly #layout: WindowLayout;

  constructor(workspaceId: WorkspaceId, deps: BoardDeps) {
    const { gateway, queue, agents } = deps;
    const items = new BoardItems(queue, deps.windowSize);
    const agentWindows = new AgentWindows({ workspaceId, gateway, queue, agents, items });
    this.workspaceId = workspaceId;
    this.items = items.items;
    this.#items = items;
    this.#agentWindows = agentWindows;
    this.#sync = new BoardSync({
      workspaceId,
      gateway,
      agents,
      items,
      restorePickups: (board) => {
        agentWindows.restorePickups(board);
      },
    });
    this.#windows = new ItemWindows(queue, items);
    this.#layout = new WindowLayout({ queue, agents, items, agentWindows });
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
  get maxZ(): number {
    return this.#items.maxZ;
  }
  /** This workspace's chats, newest activity first; a closed one has no window. */
  get chats(): { readonly agent: Agent; readonly closed: boolean }[] {
    return this.#agentWindows.chats;
  }
  get canUndo(): boolean {
    return this.#layout.canUndo;
  }
  get undoTop(): UndoTop | null {
    return this.#layout.undoTop;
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

  // Note, file, diff and GitHub windows
  newWindowSize(kind: ItemKind): Size {
    return this.#items.newWindowSize(kind);
  }
  freeRectNear(centre: Point): Rect {
    return this.#items.freeRectNear(centre);
  }
  createNote(centre: Point): ItemId | null {
    return this.#windows.createNote(centre);
  }
  createNoteAt(rect: Rect): ItemId | null {
    return this.#windows.createNoteAt(rect);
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

  // Chats
  createAgent(rect: Rect, defaults: AgentDefaults): ItemId | null {
    return this.#agentWindows.createAgent(rect, defaults);
  }
  pickUp(fromAgentId: AgentId): ItemId | null {
    return this.#agentWindows.pickUp(fromAgentId);
  }
  reopenAgent(agentId: AgentId, rect: Rect, itemId?: ItemId): ItemId | null {
    return this.#agentWindows.reopenAgent(agentId, rect, itemId);
  }
  searchClosedChats(query: string): Promise<ClosedChat[]> {
    return this.#agentWindows.searchClosedChats(query);
  }

  // Window geometry, closing and undo
  setRect(id: ItemId, rect: Rect): void {
    this.#layout.setRect(id, rect);
  }
  tidy(): void {
    this.#layout.tidy();
  }
  arrangeIntoScreens(): void {
    this.#layout.arrangeIntoScreens();
  }
  applyLayout(
    changes: ReadonlyMap<ItemId, Rect & { readonly z?: number }>,
    kind: 'move' | 'resize' | 'layout',
  ): void {
    this.#layout.applyLayout(changes, kind);
  }
  reflow(aspect: number): Rect | null {
    return this.#layout.reflow(aspect);
  }
  bringToFront(id: ItemId): void {
    this.#layout.bringToFront(id);
  }
  commit(id: ItemId): void {
    this.#layout.commit(id);
  }
  fitFileWidth(id: ItemId, target: number, viewer: number): void {
    this.#layout.fitFileWidth(id, target, viewer);
  }
  deleteItem(id: ItemId, options?: { undoable?: boolean; fill?: boolean }): void {
    this.#layout.deleteItem(id, options);
  }
  undo(): void {
    this.#layout.undo();
  }
}

/** One cached `BoardStore` per workspace, so switching tabs shows a board at once. */
export class BoardStores {
  syncStatus = $state<SyncStatus>({ state: 'idle', pending: 0, lastError: null });

  readonly #deps: BoardDeps;
  // Not reactive: pages look stores up while rendering, where creating one must not count as
  // a state change.
  readonly #stores: KeyedCache<WorkspaceId, BoardStore>;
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

  get(workspaceId: WorkspaceId): BoardStore {
    return this.#stores.get(workspaceId);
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
