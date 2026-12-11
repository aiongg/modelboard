import type {
  Board,
  BoardId,
  CreateWorkspaceInput,
  ItemId,
  MetaResponse,
  Workspace,
  WorkspaceId,
} from '@modelboard/shared';
import type { CreateNoteInput, Note, UpdateNotePatch } from '../core/note.ts';

export interface BoardSnapshot {
  readonly board: Board;
  readonly notes: Note[];
}

/**
 * Everything the app needs from the backend. Every call may take hundreds of milliseconds and
 * may fail; implementations reject with a `GatewayError` so callers can tell whether to retry.
 */
export interface BoardGateway {
  getMeta(): Promise<MetaResponse>;
  listWorkspaces(): Promise<Workspace[]>;
  openWorkspace(input: CreateWorkspaceInput): Promise<Workspace>;
  getSnapshot(workspaceId: WorkspaceId): Promise<BoardSnapshot>;
  createNote(boardId: BoardId, input: CreateNoteInput): Promise<Note>;
  updateNote(noteId: ItemId, patch: UpdateNotePatch): Promise<Note>;
  deleteNote(noteId: ItemId): Promise<void>;
}
