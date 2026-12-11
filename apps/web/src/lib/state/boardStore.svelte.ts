import {
  byRecentActivity,
  EMPTY_USAGE,
  DEFAULT_AGENT_TITLE,
  boundsOf,
  defaultItemSize,
  ITEM_KIND_SPECS,
  ITEM_MAX_SIZE,
  DIFF_DEFAULT_DATA,
  FILE_DEFAULT_DATA,
  NOTE_DEFAULT_DATA,
  newAgentId,
  newItemId,
  pickupTitle,
  placeNear,
  placeRightOf,
  reflowLayout,
  tidyLayout,
  type Agent,
  type AgentId,
  type AgentItem,
  type Board,
  type BoardItem,
  type BoardSnapshotResponse,
  type ClosedChat,
  type CreateBoardItemInput,
  type ItemId,
  type DiffData,
  type DiffItem,
  type ItemKind,
  type FileItem,
  type FileSelection,
  type GithubItem,
  type FileSidebar,
  type NoteColor,
  type NoteItem,
  type Point,
  type Rect,
  type Settings,
  type Size,
  type UpdateBoardItemPatch,
  type WindowSize,
  type WorkspaceId,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import { ChangedFields, missingIds } from '../core/fieldSet.ts';
import { sameSelection } from '../core/fileSelection.ts';
import { windowWidthForViewer } from '../core/fitWidth.ts';
import { KeyedCache } from '../core/keyedCache.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { errorMessage } from '../ports/errors.ts';
import { TEXT_DEBOUNCE_MS, type SaveQueue, type SyncStatus } from '../sync/saveQueue.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';

export type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly message: string };

type FrameField = 'x' | 'y' | 'width' | 'height' | 'z';

/** What an undo puts back: one gesture, a Tidy or an Arrange, or a closed window. */
export type UndoKind = 'move' | 'resize' | 'tidy' | 'arrange' | 'close';

/** The action the next `undo` reverts. `id`s grow with every action recorded on any board. */
export interface UndoTop {
  readonly id: number;
  readonly kind: UndoKind;
  /** The closed window's kind, for `close`. */
  readonly itemKind: ItemKind | null;
}

type UndoAction =
  | { readonly kind: Exclude<UndoKind, 'close'>; readonly rects: ReadonlyMap<ItemId, Rect> }
  | { readonly kind: 'close'; readonly item: BoardItem };

type UndoEntry = UndoAction & { readonly id: number };

const UNDO_MAX = 50;
let undoSerial = 0;

const rectOf = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

/** The create that puts a closed window back as it was. */
const recreateInput = (item: NoteItem | FileItem | GithubItem | DiffItem): CreateBoardItemInput => {
  const placement = { id: item.id, ...rectOf(item), z: item.z };
  switch (item.kind) {
    case 'note':
      return { ...placement, kind: 'note', data: item.data };
    case 'file':
      return { ...placement, kind: 'file', data: item.data };
    case 'github':
      return { ...placement, kind: 'github', data: item.data };
    case 'diff':
      return { ...placement, kind: 'diff', data: item.data };
  }
};

interface BoardDeps {
  readonly gateway: BoardGateway;
  readonly queue: SaveQueue;
  readonly agents: AgentsStore;
  /** The `windowSize` setting, read when a window opens. */
  readonly windowSize: () => WindowSize;
}

/** Defaults a new agent starts with; the server fills in what is missing. */
export type AgentDefaults = Pick<Settings, 'defaultModel' | 'defaultEffort' | 'defaultAccount'>;

/**
 * One workspace's board and its windows. Every mutation updates local state first and then
 * queues the write, so the UI never waits for the server. Server versions (snapshots, realtime
 * events) replace local items only when the item has no local change waiting to be sent: such
 * an echo is older than what the user sees.
 */
export class BoardStore {
  readonly workspaceId: WorkspaceId;
  board = $state<Board | null>(null);
  readonly items = new SvelteMap<ItemId, BoardItem>();
  loadState = $state<LoadState>({ kind: 'loading' });
  /**
   * Its event stream is open and a snapshot fetched since then has arrived, so its agents are
   * current. A board cached from an earlier visit is not live until then.
   */
  live = $state(false);
  readonly maxZ = $derived(
    this.items.size === 0 ? 0 : Math.max(...[...this.items.values()].map((i) => i.z)),
  );
  /** This workspace's chats, newest activity first; a closed one has no window. */
  readonly chats: { readonly agent: Agent; readonly closed: boolean }[] = $derived.by(() => {
    const windowed: AgentId[] = [...this.items.values()].flatMap((item) =>
      item.kind === 'agent' ? [item.data.agentId] : [],
    );
    return byRecentActivity(
      [...this.#deps.agents.agents.values()].filter((a) => a.workspaceId === this.workspaceId),
    ).map((agent) => ({ agent, closed: !windowed.includes(agent.id) }));
  });

  /** The user's own window actions on this board, oldest first; agents' and remote ones never. */
  #undoStack = $state.raw<readonly UndoEntry[]>([]);
  readonly canUndo = $derived(this.#undoStack.length > 0);
  readonly undoTop: UndoTop | null = $derived.by(() => {
    const top = this.#undoStack.at(-1);
    if (!top) return null;
    return { id: top.id, kind: top.kind, itemKind: top.kind === 'close' ? top.item.kind : null };
  });

  readonly #deps: BoardDeps;
  /** Frame fields changed locally (drag, resize, raise) and not yet handed to the queue. */
  readonly #dirty = new ChangedFields<ItemId, FrameField>();
  /** Where each window being moved or resized was when the gesture began; `commit` ends it. */
  readonly #gestures = new SvelteMap<ItemId, Rect>();
  #loading: Promise<void> | null = null;
  #reloadQueued = false;
  /** Counts stream openings; a snapshot makes the board live if fetched after the last one. */
  #streamGeneration = 0;
  #streaming = false;

  constructor(workspaceId: WorkspaceId, deps: BoardDeps) {
    this.workspaceId = workspaceId;
    this.#deps = deps;
  }

  /**
   * Fetches the snapshot. A call while a fetch runs fetches once more after it, because the
   * running one may have read the server before the change that prompted the call.
   */
  load(): Promise<void> {
    if (this.#loading) {
      this.#reloadQueued = true;
      return this.#loading;
    }
    const run = this.#fetch().finally(() => {
      this.#loading = null;
      if (this.#reloadQueued) {
        this.#reloadQueued = false;
        void this.load();
      }
    });
    this.#loading = run;
    return run;
  }

  /** Its event stream (re)opened: fetches the snapshot, after which the board is live. */
  streamOpened(): void {
    this.#streamGeneration += 1;
    this.#streaming = true;
    void this.load();
  }

  /** Its event stream was closed: what it shows may fall behind. */
  streamClosed(): void {
    this.#streaming = false;
    this.live = false;
  }

  /** Loads the board the first time it is shown; later visits show the cached copy. */
  ensureLoaded(): void {
    if (!this.board && !this.#loading) void this.load();
  }

  applyRemoteItem(item: BoardItem): void {
    if (this.#hasLocalChanges(item.id)) return;
    this.items.set(item.id, item);
  }

  applyRemoteDelete(id: ItemId): void {
    if (this.#hasLocalChanges(id)) return;
    this.items.delete(id);
  }

  /** Creates a default note in the free spot nearest `centre` (world coordinates); returns its id. */
  createNote(centre: Point): ItemId | null {
    return this.#createItem(centre, { kind: 'note', data: { ...NOTE_DEFAULT_DATA } });
  }

  /** Creates a file window on the workspace folder in the free spot nearest `centre`; returns its id. */
  createFile(centre: Point): ItemId | null {
    return this.#createItem(centre, { kind: 'file', data: { ...FILE_DEFAULT_DATA, fit: true } });
  }

  /** Creates a diff window on the working tree in the free spot nearest `centre`; returns its id. */
  createDiff(centre: Point): ItemId | null {
    return this.#createItem(centre, { kind: 'diff', data: { ...DIFF_DEFAULT_DATA } });
  }

  /**
   * Creates a diff window on the working tree showing `path`, right of `near.beside` if it has
   * room, else near `centre`; returns its id.
   */
  openDiffWindow(path: string, near: { beside: ItemId | null; centre: Point }): ItemId | null {
    const anchor = near.beside === null ? undefined : this.items.get(near.beside);
    const placed =
      anchor && placeRightOf(anchor, this.newWindowSize('diff'), [...this.items.values()]);
    return this.#createItem(
      near.centre,
      { kind: 'diff', data: { ...DIFF_DEFAULT_DATA, path } },
      placed,
    );
  }

  /** Changes what a diff window compares or shows; a new comparison goes back to the file list. */
  setDiffData(id: ItemId, change: Partial<DiffData>): void {
    const item = this.items.get(id);
    if (item?.kind !== 'diff') return;
    const data = { ...item.data, ...change };
    if (
      data.base === item.data.base &&
      data.head === item.data.head &&
      data.path === item.data.path
    ) {
      return;
    }
    this.items.set(id, { ...item, data, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data } });
  }

  /** Creates a file window showing `path` at `rect`, or the nearest free spot, and returns its id. */
  createFileAt(rect: Rect, path: string): ItemId | null {
    const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    return this.#createItem(
      centre,
      { kind: 'file', data: { path } },
      this.freeRectNear(centre, rect),
    );
  }

  /**
   * Shows `path` (at `line`) in the file window that has it, or in a new one: beside the window
   * `beside`, or in the free spot nearest `centre` when that window is not on the board. Returns the window's id.
   */
  openFile(
    path: string,
    line: number | null,
    near: { beside: ItemId | null; centre: Point },
  ): ItemId | null {
    const existing = [...this.items.values()].find(
      (i): i is FileItem => i.kind === 'file' && i.data.path === path,
    );
    if (existing) {
      this.#setFileData(existing, { path, line });
      return existing.id;
    }
    return this.openFileWindow(path, line, near);
  }

  /** Creates a file window for `path`, right of `near.beside` if it has room, else near `centre`. */
  openFileWindow(
    path: string,
    line: number | null,
    near: { beside: ItemId | null; centre: Point },
  ): ItemId | null {
    const anchor = near.beside === null ? undefined : this.items.get(near.beside);
    // A window popped out of a file window takes its size.
    const size =
      anchor?.kind === 'file'
        ? { width: anchor.width, height: anchor.height }
        : this.newWindowSize('file');
    const placed = anchor && placeRightOf(anchor, size, [...this.items.values()]);
    const sidebar = anchor?.kind === 'file' ? anchor.data.sidebar : undefined;
    return this.#createItem(
      near.centre,
      {
        kind: 'file',
        data: { path, ...(line !== null && { line }), ...(sidebar && { sidebar }), fit: true },
      },
      placed,
    );
  }

  #setFileData(item: FileItem, data: { path: string; line: number | null }): void {
    if (item.data.path === data.path && (item.data.line ?? null) === data.line) return;
    // The picked lines belong to the file they were picked in.
    const next =
      item.data.path === data.path
        ? { ...data, selection: item.data.selection ?? null }
        : { ...data, selection: null };
    this.items.set(item.id, {
      ...item,
      data: { ...item.data, ...next },
      updatedAt: nowTimestamp(),
    });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: item.id, patch: { data: next } });
  }

  #createItem(
    centre: Point,
    content:
      | Pick<NoteItem, 'kind' | 'data'>
      | Pick<FileItem, 'kind' | 'data'>
      | Pick<DiffItem, 'kind' | 'data'>,
    placed?: Rect,
  ): ItemId | null {
    const board = this.board;
    if (!board) return null;
    const rect = placed ?? this.freeRectNear(centre, this.newWindowSize(content.kind));
    const now = nowTimestamp();
    const item: NoteItem | FileItem | DiffItem = {
      id: newItemId(),
      boardId: board.id,
      ...rect,
      z: this.maxZ + 1,
      createdAt: now,
      updatedAt: now,
      ...content,
    };
    this.items.set(item.id, item);
    const { id, x, y, width, height, z } = item;
    this.#deps.queue.enqueue({
      kind: 'createItem',
      itemId: id,
      boardId: board.id,
      input: { id, x, y, width, height, z, ...content },
    });
    return id;
  }

  /** Shows a file or folder in a file window, with `line` highlighted (null: none). */
  navigateFile(id: ItemId, path: string, line: number | null = null): void {
    const item = this.items.get(id);
    if (item?.kind !== 'file') return;
    if (item.data.path === path && (item.data.line ?? null) === line) return;
    // The picked lines belong to the file they were picked in.
    const data = item.data.path === path ? { line } : { path, line, selection: null };
    this.items.set(id, { ...item, data: { ...item.data, ...data }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data } });
  }

  /** Saves a file window's sidebar width and whether it shows. */
  setFileSidebar(id: ItemId, sidebar: FileSidebar): void {
    const item = this.items.get(id);
    if (item?.kind !== 'file') return;
    const current = item.data.sidebar;
    if (current?.width === sidebar.width && current.open === sidebar.open) return;
    this.items.set(id, { ...item, data: { ...item.data, sidebar }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data: { sidebar } } });
  }

  /** Widens or narrows a file window so its viewer, now `viewer` px wide, is `target` px wide. */
  fitFileWidth(id: ItemId, target: number, viewer: number): void {
    const item = this.items.get(id);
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

  /** Marks a new file window's first fit as done (or not). */
  setFileFit(id: ItemId, fit: boolean): void {
    const item = this.items.get(id);
    if (item?.kind !== 'file' || (item.data.fit ?? false) === fit) return;
    this.items.set(id, { ...item, data: { ...item.data, fit }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data: { fit } } });
  }

  /** Sets the lines picked in a file window, or clears them. */
  setFileSelection(id: ItemId, selection: FileSelection | null): void {
    const item = this.items.get(id);
    if (item?.kind !== 'file' || sameSelection(item.data.selection ?? null, selection)) return;
    this.items.set(id, { ...item, data: { ...item.data, selection }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data: { selection } } });
  }

  /** The size of a new window of `kind`, from the `windowSize` setting; notes have their own. */
  newWindowSize(kind: ItemKind): Size {
    return defaultItemSize(kind, this.#deps.windowSize());
  }

  /** The free spot nearest `centre` (world coordinates) for a new window of `size`. */
  freeRectNear(centre: Point, size: Size): Rect {
    return placeNear(centre, size, [...this.items.values()]);
  }

  /** Creates an agent and its window at `rect` (already snapped) and returns the window id. */
  createAgent(rect: Rect, defaults: AgentDefaults): ItemId | null {
    const board = this.board;
    if (!board) return null;
    const { agent, item } = this.#addLocalAgent(board, rect, {
      title: DEFAULT_AGENT_TITLE,
      model: defaults.defaultModel,
      effort: defaults.defaultEffort,
      account: defaults.defaultAccount,
      parentAgentId: null,
    });
    this.#deps.queue.enqueue({
      kind: 'createAgent',
      itemId: item.id,
      workspaceId: this.workspaceId,
      input: {
        agentId: agent.id,
        itemId: item.id,
        ...rect,
        model: agent.model,
        effort: agent.effort,
        ...(agent.account !== null && { account: agent.account }),
      },
    });
    return item.id;
  }

  /**
   * Opens a new chat beside `fromAgentId`'s window with the same model, effort and account,
   * waiting on the pickup until the user continues, and moves the old chat's composer text and
   * attachments into its composer. Returns the new window's id.
   */
  pickUp(fromAgentId: AgentId): ItemId | null {
    const board = this.board;
    const from = this.#deps.agents.get(fromAgentId);
    if (!board || !from) return null;
    const fromItem = [...this.items.values()].find(
      (i) => i.kind === 'agent' && i.data.agentId === fromAgentId,
    );
    const anchor = fromItem ?? { x: 0, y: 0, width: 0, height: 0 };
    const rect = placeRightOf(anchor, this.newWindowSize('agent'), [...this.items.values()]);
    const { agent, item } = this.#addLocalAgent(board, rect, {
      title: pickupTitle(from.title),
      model: from.model,
      effort: from.effort,
      account: from.account,
      parentAgentId: from.id,
      pendingPickup: { agentId: from.id, itemId: fromItem?.id ?? null, title: from.title },
    });
    this.#deps.agents.addToDraft(agent.id, this.#deps.agents.takeDraft(fromAgentId));
    this.#deps.queue.enqueue({
      kind: 'pickUpAgent',
      itemId: item.id,
      workspaceId: this.workspaceId,
      fromAgentId,
      input: { agentId: agent.id, itemId: item.id, ...rect },
      agent,
    });
    return item.id;
  }

  /**
   * Pickups of this board the server has not confirmed, e.g. queued before a reload: shows their
   * window, unless it is being closed, and the message of one an earlier release saved.
   */
  #restorePickups(board: Board): void {
    const ops = this.#deps.queue.pendingOps();
    const closing = ops.flatMap((o) => (o.kind === 'deleteItem' ? [o.itemId] : []));
    for (const op of ops) {
      if (op.kind !== 'pickUpAgent' || op.workspaceId !== this.workspaceId) continue;
      if (!this.#deps.agents.get(op.agent.id)) {
        // An earlier release saved the agent without `pendingPickup`.
        this.#deps.agents.addLocal({ ...op.agent, pendingPickup: op.agent.pendingPickup ?? null });
      }
      if (!closing.includes(op.itemId) && !this.items.has(op.itemId)) {
        const { x, y, width, height } = op.input;
        const size = this.newWindowSize('agent');
        this.items.set(op.itemId, {
          id: op.itemId,
          boardId: board.id,
          kind: 'agent',
          x,
          y,
          width: width ?? size.width,
          height: height ?? size.height,
          z: this.maxZ + 1,
          createdAt: op.agent.createdAt,
          updatedAt: op.agent.createdAt,
          data: { agentId: op.agent.id },
        });
      }
      const { messageId, text = '', attachments = [] } = op.input;
      if (messageId !== undefined) {
        this.#deps.agents.showOutgoing(op.agent.id, {
          id: messageId,
          text,
          createdAt: op.agent.createdAt,
          attachments,
          state: 'sending',
          ...(op.pickedUpFrom && { pickedUpFrom: op.pickedUpFrom }),
        });
      }
    }
  }

  #addLocalAgent(
    board: Board,
    rect: Rect,
    fields: Pick<Agent, 'title' | 'model' | 'effort' | 'account' | 'parentAgentId'> &
      Partial<Pick<Agent, 'pendingPickup'>>,
  ): { agent: Agent; item: AgentItem } {
    const now = nowTimestamp();
    const agent: Agent = {
      id: newAgentId(),
      workspaceId: this.workspaceId,
      pendingPickup: null,
      ...fields,
      claudeSessionId: null,
      status: 'idle',
      turnStartedAt: null,
      lastActivityAt: null,
      usage: EMPTY_USAGE,
      context: null,
      handoff: null,
      createdAt: now,
      updatedAt: now,
    };
    const item: AgentItem = {
      id: newItemId(),
      boardId: board.id,
      kind: 'agent',
      ...rect,
      z: this.maxZ + 1,
      createdAt: now,
      updatedAt: now,
      data: { agentId: agent.id },
    };
    this.#deps.agents.addLocal(agent);
    this.items.set(item.id, item);
    return { agent, item };
  }

  /**
   * Puts a closed chat's window back at `rect` (already snapped) and returns its id. An agent
   * that has a window keeps it: its id is returned instead. `itemId` reuses the closed window's
   * id, so the write waits behind the close in that window's queue.
   */
  reopenAgent(agentId: AgentId, rect: Rect, itemId: ItemId = newItemId()): ItemId | null {
    const board = this.board;
    if (!board) return null;
    const existing = [...this.items.values()].find(
      (i) => i.kind === 'agent' && i.data.agentId === agentId,
    );
    if (existing) return existing.id;
    const now = nowTimestamp();
    const item: AgentItem = {
      id: itemId,
      boardId: board.id,
      kind: 'agent',
      ...rect,
      z: this.maxZ + 1,
      createdAt: now,
      updatedAt: now,
      data: { agentId },
    };
    this.items.set(item.id, item);
    this.#deps.queue.enqueue({
      kind: 'openAgentWindow',
      itemId: item.id,
      agentId,
      input: { itemId: item.id, ...rect },
    });
    return item.id;
  }

  /** Closed chats whose title or messages match `query`, from the server. */
  searchClosedChats(query: string): Promise<ClosedChat[]> {
    return this.#deps.gateway.listClosedChats(this.workspaceId, query);
  }

  /** Moves or resizes a window locally; `commit` saves it and ends the gesture. */
  setRect(id: ItemId, rect: Rect): void {
    const item = this.items.get(id);
    if (!item) return;
    if (!this.#gestures.has(id)) this.#gestures.set(id, rectOf(item));
    this.#setRect(item, rect);
  }

  #setRect(item: BoardItem, rect: Rect): void {
    const id = item.id;
    const changed = (['x', 'y', 'width', 'height'] as const).filter((k) => item[k] !== rect[k]);
    if (changed.length === 0) return;
    this.#dirty.add(id, changed);
    this.items.set(id, { ...item, ...rect, updatedAt: nowTimestamp() });
  }

  /** Cleans up the windows where they are (see `tidyLayout`) and saves each changed one. */
  tidy(): void {
    const items = [...this.items.values()];
    const rects = tidyLayout(
      items.map((item) => ({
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
    const items = [...this.items.values()];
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

  /** Moves and resizes the given windows, saving each one; returns the rects of those that changed. */
  #applyRects(rects: ReadonlyMap<ItemId, Rect>): Map<ItemId, Rect> | null {
    const previous = new SvelteMap<ItemId, Rect>();
    for (const [id, to] of rects) {
      const item = this.items.get(id);
      if (!item) continue;
      const { x, y, width, height } = item;
      if (x === to.x && y === to.y && width === to.width && height === to.height) continue;
      previous.set(id, { x, y, width, height });
      this.#setRect(item, rectOf(to));
      this.#save(id);
    }
    return previous.size === 0 ? null : previous;
  }

  /** Raises a window above all others locally; `commit` saves it. */
  bringToFront(id: ItemId): void {
    const item = this.items.get(id);
    if (!item) return;
    const max = this.maxZ;
    const alone = [...this.items.values()].every((i) => i.id === id || i.z < max);
    if (item.z === max && alone) return;
    this.#dirty.add(id, ['z']);
    this.items.set(id, { ...item, z: max + 1, updatedAt: nowTimestamp() });
  }

  /**
   * Saves the window's moved, resized or raised frame in one request. A move or resize since the
   * last commit is one undo step.
   */
  commit(id: ItemId): void {
    const start = this.#gestures.get(id);
    this.#gestures.delete(id);
    const item = this.items.get(id);
    if (start && item) {
      const resized = item.width !== start.width || item.height !== start.height;
      const moved = item.x !== start.x || item.y !== start.y;
      if (resized || moved) {
        this.#record({ kind: resized ? 'resize' : 'move', rects: new SvelteMap([[id, start]]) });
      }
    }
    this.#save(id);
  }

  #save(id: ItemId): void {
    const fields = this.#dirty.take(id);
    const item = this.items.get(id);
    if (fields.length === 0 || !item) return;
    const patch: UpdateBoardItemPatch = {};
    for (const field of fields) patch[field] = item[field];
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch });
  }

  /** Text is saved after a short pause in typing, or at once by `commitText`. */
  editNoteText(id: ItemId, text: string): void {
    const item = this.items.get(id);
    if (item?.kind !== 'note') return;
    this.items.set(id, { ...item, data: { ...item.data, text }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue(
      { kind: 'updateItem', itemId: id, patch: { data: { text } } },
      { debounceMs: TEXT_DEBOUNCE_MS },
    );
  }

  setNoteColor(id: ItemId, color: NoteColor): void {
    const item = this.items.get(id);
    if (item?.kind !== 'note' || item.data.color === color) return;
    this.items.set(id, { ...item, data: { ...item.data, color }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data: { color } } });
  }

  /** Replaces the numbers a GitHub window tracks. */
  setGithubItems(id: ItemId, items: number[]): void {
    const item = this.items.get(id);
    if (item?.kind !== 'github') return;
    this.items.set(id, { ...item, data: { ...item.data, items }, updatedAt: nowTimestamp() });
    this.#deps.queue.enqueue({ kind: 'updateItem', itemId: id, patch: { data: { items } } });
  }

  commitText(id: ItemId): void {
    this.#deps.queue.flush(id);
  }

  /**
   * Removes the window; for an agent, the server stops the agent and keeps its record. `undoable:
   * false` keeps it out of the undo stack, for a window that only stood for unfinished work.
   */
  deleteItem(id: ItemId, { undoable = true }: { undoable?: boolean } = {}): void {
    const item = this.items.get(id);
    if (!item) return;
    this.items.delete(id);
    this.#dirty.delete(id);
    this.#gestures.delete(id);
    this.#deps.queue.enqueue({ kind: 'deleteItem', itemId: id });
    if (undoable) this.#record({ kind: 'close', item });
  }

  /**
   * Reverts the user's last recorded window action on this board: windows moved, resized, tidied
   * or arranged go back where they were (those since closed are skipped), and a closed window
   * comes back where it was. An undo is not itself recorded.
   */
  undo(): void {
    const entry = this.#undoStack.at(-1);
    if (!entry) return;
    this.#undoStack = this.#undoStack.slice(0, -1);
    if (entry.kind === 'close') this.#reopen(entry.item);
    else this.#applyRects(entry.rects);
  }

  #record(action: UndoAction): void {
    undoSerial += 1;
    this.#undoStack = [...this.#undoStack, { ...action, id: undoSerial }].slice(-UNDO_MAX);
  }

  /**
   * Puts a closed window back with its id, in front. The server deleted it, so windows other
   * than chats are created again from the copy kept at closing, with any text not yet saved;
   * an agent's window opens again. Either write waits behind the close in the item's queue.
   */
  #reopen(closed: BoardItem): void {
    const board = this.board;
    if (!board || this.items.has(closed.id)) return;
    if (closed.kind === 'agent') {
      if (this.#deps.agents.get(closed.data.agentId)) {
        this.reopenAgent(closed.data.agentId, rectOf(closed), closed.id);
      }
      return;
    }
    const item = { ...closed, z: this.maxZ + 1, updatedAt: nowTimestamp() };
    this.items.set(item.id, item);
    this.#deps.queue.enqueue({
      kind: 'createItem',
      itemId: item.id,
      boardId: board.id,
      input: recreateInput(item),
    });
  }

  async #fetch(): Promise<void> {
    if (!this.board) this.loadState = { kind: 'loading' };
    const generation = this.#streamGeneration;
    try {
      this.#applySnapshot(await this.#deps.gateway.getSnapshot(this.workspaceId));
      this.loadState = { kind: 'ready' };
      if (this.#streaming && generation === this.#streamGeneration) this.live = true;
    } catch (error) {
      // A cached board stays usable; only a board never loaded shows the failure.
      if (!this.board) this.loadState = { kind: 'failed', message: errorMessage(error) };
      else console.warn('Board refresh failed', error);
    }
  }

  #applySnapshot(snapshot: BoardSnapshotResponse): void {
    this.board = snapshot.board;
    for (const id of missingIds(this.items.keys(), snapshot.items)) this.applyRemoteDelete(id);
    for (const item of snapshot.items) this.applyRemoteItem(item);
    for (const agent of snapshot.agents) this.#deps.agents.upsert(agent);
    this.#restorePickups(snapshot.board);
  }

  #hasLocalChanges(id: ItemId): boolean {
    return this.#dirty.has(id) || this.#deps.queue.isPending(id);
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
