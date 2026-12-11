import {
  ITEM_KIND_SPECS,
  NOTE_DEFAULT_DATA,
  newItemId,
  newWorkspaceId,
  type Board,
  type ItemId,
  type Point,
} from '@modelboard/shared';
import { SvelteMap } from 'svelte/reactivity';
import { nowTimestamp } from '../core/clock.ts';
import type { Note } from '../core/note.ts';
import { findFreeSpot } from '../core/placement.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import { errorMessage } from '../ports/errors.ts';
import { TEXT_DEBOUNCE_MS, type SaveQueue, type SyncStatus } from '../sync/saveQueue.ts';

/** Offset between notes created at the same spot, in world units. */
const STACK_OFFSET = 24;

export type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * The open board and its notes. Every mutation updates local state first and then queues the
 * write, so the UI never waits for the server; server responses are not applied back because
 * newer local edits may already exist.
 */
export class BoardStore {
  board = $state<Board | null>(null);
  readonly notes = new SvelteMap<ItemId, Note>();
  loadState = $state<LoadState>({ kind: 'loading' });
  syncStatus = $state<SyncStatus>({ state: 'idle', pending: 0, lastError: null });

  readonly #gateway: BoardGateway;
  readonly #queue: SaveQueue;
  readonly #unsubscribe: () => void;

  constructor(gateway: BoardGateway, queue: SaveQueue) {
    this.#gateway = gateway;
    this.#queue = queue;
    this.#unsubscribe = queue.subscribe((status) => {
      this.syncStatus = status;
    });
  }

  /** Opens the most recently opened workspace's board, or a workspace for the home folder. */
  async load(): Promise<void> {
    this.loadState = { kind: 'loading' };
    try {
      const workspaces = await this.#gateway.listWorkspaces();
      const workspace =
        workspaces[0] ??
        (await this.#gateway.openWorkspace({
          id: newWorkspaceId(),
          path: (await this.#gateway.getMeta()).homeDir,
        }));
      const snapshot = await this.#gateway.getSnapshot(workspace.id);
      this.notes.clear();
      for (const note of snapshot.notes) this.notes.set(note.id, note);
      this.board = snapshot.board;
      this.loadState = { kind: 'ready' };
    } catch (error) {
      this.loadState = { kind: 'failed', message: errorMessage(error) };
    }
  }

  /** Creates a default note centred on `centre` (world coordinates) and returns its id. */
  createNote(centre: Point): ItemId | null {
    const board = this.board;
    if (!board) return null;
    const { width, height } = ITEM_KIND_SPECS.note.defaultSize;
    const { color, text } = NOTE_DEFAULT_DATA;
    const position = findFreeSpot(
      { x: Math.round(centre.x - width / 2), y: Math.round(centre.y - height / 2) },
      this.notes.values(),
      STACK_OFFSET,
    );
    const now = nowTimestamp();
    const note: Note = {
      id: newItemId(),
      boardId: board.id,
      ...position,
      width,
      height,
      color,
      text,
      createdAt: now,
      updatedAt: now,
    };
    this.notes.set(note.id, note);
    this.#queue.enqueue({
      kind: 'createNote',
      noteId: note.id,
      boardId: board.id,
      input: { id: note.id, x: note.x, y: note.y, width, height, color, text },
    });
    return note.id;
  }

  /** Moves a note locally while it is dragged; `commitMove` saves the final position. */
  moveNote(id: ItemId, position: Point): void {
    this.#patchLocal(id, { x: position.x, y: position.y });
  }

  commitMove(id: ItemId): void {
    const note = this.notes.get(id);
    if (!note) return;
    this.#queue.enqueue({ kind: 'updateNote', noteId: id, patch: { x: note.x, y: note.y } });
  }

  /** Text is saved after a short pause in typing, or at once by `commitText`. */
  editNoteText(id: ItemId, text: string): void {
    if (!this.#patchLocal(id, { text })) return;
    this.#queue.enqueue(
      { kind: 'updateNote', noteId: id, patch: { text } },
      { debounceMs: TEXT_DEBOUNCE_MS },
    );
  }

  commitText(id: ItemId): void {
    this.#queue.flush(id);
  }

  deleteNote(id: ItemId): void {
    if (!this.notes.delete(id)) return;
    this.#queue.enqueue({ kind: 'deleteNote', noteId: id });
  }

  /** Sends debounced edits now, e.g. before the page is hidden. */
  flushPending(): void {
    this.#queue.flushAll();
  }

  dispose(): void {
    this.#unsubscribe();
  }

  #patchLocal(id: ItemId, fields: Partial<Pick<Note, 'x' | 'y' | 'text'>>): boolean {
    const note = this.notes.get(id);
    if (!note) return false;
    this.notes.set(id, { ...note, ...fields, updatedAt: nowTimestamp() });
    return true;
  }
}
