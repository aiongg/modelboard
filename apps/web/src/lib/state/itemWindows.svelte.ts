import {
  DIFF_DEFAULT_DATA,
  FILE_DEFAULT_DATA,
  NOTE_DEFAULT_DATA,
  newItemId,
  placeRightOf,
  type DiffData,
  type DiffItem,
  type FileItem,
  type FileSelection,
  type FileSidebar,
  type ItemId,
  type NoteColor,
  type NoteItem,
  type Point,
  type Rect,
  NOT_A_CARD,
} from '@modelboard/shared';
import { nowTimestamp } from '../core/clock.ts';
import { sameSelection } from '../core/fileSelection.ts';
import { TEXT_DEBOUNCE_MS, type SaveQueue } from '../sync/saveQueue.ts';
import type { BoardItems } from './boardItems.svelte.ts';

/** Where a new window goes: right of the window `beside` if it has room, else near `centre`. */
export interface NearWindow {
  readonly beside: ItemId | null;
  readonly centre: Point;
}

/** A board's note, file, diff and GitHub windows: opening them and editing what they show. */
export class ItemWindows {
  readonly #queue: SaveQueue;
  readonly #items: BoardItems;

  constructor(queue: SaveQueue, items: BoardItems) {
    this.#queue = queue;
    this.#items = items;
  }

  /** Creates a default note in the free spot nearest `centre` (world coordinates); returns its id. */
  createNote(centre: Point): ItemId | null {
    return this.#createItem(centre, { kind: 'note', data: { ...NOTE_DEFAULT_DATA } });
  }

  /** Creates a file window on the project folder in the free spot nearest `centre`; returns its id. */
  createFile(centre: Point): ItemId | null {
    return this.#createItem(centre, { kind: 'file', data: { ...FILE_DEFAULT_DATA, fit: true } });
  }

  /** Creates a diff window on the working tree in the free spot nearest `centre`; returns its id. */
  createDiff(centre: Point): ItemId | null {
    return this.#createItem(centre, { kind: 'diff', data: { ...DIFF_DEFAULT_DATA } });
  }

  /** Creates a diff window on the working tree showing `path`; returns its id. */
  openDiffWindow(path: string, near: NearWindow): ItemId | null {
    const items = this.#items;
    const anchor = near.beside === null ? undefined : items.items.get(near.beside);
    const placed = anchor && placeRightOf(anchor, items.newWindowSize('diff'), items.list());
    return this.#createItem(
      near.centre,
      { kind: 'diff', data: { ...DIFF_DEFAULT_DATA, path } },
      placed,
    );
  }

  /** Creates a file window showing `path` at `rect`, or the nearest free spot, and returns its id. */
  createFileAt(rect: Rect, path: string): ItemId | null {
    const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    return this.#createItem(
      centre,
      { kind: 'file', data: { path } },
      this.#items.freeRectNear(centre, rect),
    );
  }

  /**
   * Shows `path` (at `line`) in the file window that has it, or in a new one: beside the window
   * `beside`, or in the free spot nearest `centre` when that window is not on the board. Returns the window's id.
   */
  openFile(path: string, line: number | null, near: NearWindow): ItemId | null {
    const existing = this.#items
      .list()
      .find((i): i is FileItem => i.kind === 'file' && i.data.path === path);
    if (existing) {
      this.#setFileData(existing, { path, line });
      return existing.id;
    }
    return this.openFileWindow(path, line, near);
  }

  /** Creates a file window for `path`, right of `near.beside` if it has room, else near `centre`. */
  openFileWindow(path: string, line: number | null, near: NearWindow): ItemId | null {
    const items = this.#items;
    const anchor = near.beside === null ? undefined : items.items.get(near.beside);
    // A window popped out of a file window takes its size.
    const size =
      anchor?.kind === 'file'
        ? { width: anchor.width, height: anchor.height }
        : items.newWindowSize('file');
    const placed = anchor && placeRightOf(anchor, size, items.list());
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

  /** Changes what a diff window compares or shows; a new comparison goes back to the file list. */
  setDiffData(id: ItemId, change: Partial<DiffData>): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'diff') return;
    const data = { ...item.data, ...change };
    if (
      data.base === item.data.base &&
      data.head === item.data.head &&
      data.path === item.data.path
    ) {
      return;
    }
    this.#items.patchData(item, data);
  }

  /** Shows a file or folder in a file window, with `line` highlighted (null: none). */
  navigateFile(id: ItemId, path: string, line: number | null = null): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'file') return;
    if (item.data.path === path && (item.data.line ?? null) === line) return;
    // The picked lines belong to the file they were picked in.
    this.#items.patchData(
      item,
      item.data.path === path ? { line } : { path, line, selection: null },
    );
  }

  /** Saves a file window's sidebar width and whether it shows. */
  setFileSidebar(id: ItemId, sidebar: FileSidebar): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'file') return;
    const current = item.data.sidebar;
    if (current?.width === sidebar.width && current.open === sidebar.open) return;
    this.#items.patchData(item, { sidebar });
  }

  /** Marks a new file window's first fit as done (or not). */
  setFileFit(id: ItemId, fit: boolean): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'file' || (item.data.fit ?? false) === fit) return;
    this.#items.patchData(item, { fit });
  }

  /** Sets the lines picked in a file window, or clears them. */
  setFileSelection(id: ItemId, selection: FileSelection | null): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'file' || sameSelection(item.data.selection ?? null, selection)) return;
    this.#items.patchData(item, { selection });
  }

  /** Text is saved after a short pause in typing, or at once by `commitText`. */
  editNoteText(id: ItemId, text: string): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'note') return;
    this.#items.patchData(item, { text }, { debounceMs: TEXT_DEBOUNCE_MS });
  }

  setNoteColor(id: ItemId, color: NoteColor): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'note' || item.data.color === color) return;
    this.#items.patchData(item, { color });
  }

  /** Replaces the numbers a GitHub window tracks. */
  setGithubItems(id: ItemId, items: number[]): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'github') return;
    this.#items.patchData(item, { items });
  }

  /** Saves the title a GitHub window shows instead of its repository. */
  setGithubTitle(id: ItemId, title: string): void {
    const item = this.#items.items.get(id);
    if (item?.kind !== 'github') return;
    this.#items.patchData(item, { title });
  }

  commitText(id: ItemId): void {
    this.#queue.flush(id);
  }

  #setFileData(item: FileItem, data: { path: string; line: number | null }): void {
    if (item.data.path === data.path && (item.data.line ?? null) === data.line) return;
    // The picked lines belong to the file they were picked in.
    const selection = item.data.path === data.path ? (item.data.selection ?? null) : null;
    this.#items.patchData(item, { ...data, selection });
  }

  #createItem(
    centre: Point,
    content:
      | Pick<NoteItem, 'kind' | 'data'>
      | Pick<FileItem, 'kind' | 'data'>
      | Pick<DiffItem, 'kind' | 'data'>,
    placed?: Rect,
  ): ItemId | null {
    const items = this.#items;
    const board = items.board;
    if (!board) return null;
    const rect = placed ?? items.freeRectNear(centre, items.newWindowSize(content.kind));
    const now = nowTimestamp();
    const item: NoteItem | FileItem | DiffItem = {
      id: newItemId(),
      boardId: board.id,
      ...rect,
      z: items.maxZ + 1,
      createdAt: now,
      updatedAt: now,
      ...NOT_A_CARD,
      ...content,
    };
    items.items.set(item.id, item);
    const { id, x, y, width, height, z } = item;
    this.#queue.enqueue({
      kind: 'createItem',
      itemId: id,
      boardId: board.id,
      input: { id, x, y, width, height, z, ...content },
    });
    return id;
  }
}
