import type {
  Board,
  BoardId,
  BoardSnapshotResponse,
  CreateBoardInput,
  CreateNoteInput,
  Note,
  NoteId,
  UpdateNotePatch,
} from '@modelboard/shared';

export type BoardSnapshot = BoardSnapshotResponse;

/**
 * Everything the app needs from the backend. Every call may take hundreds of milliseconds and
 * may fail; implementations reject with a `GatewayError` so callers can tell whether to retry.
 */
export interface BoardGateway {
  listBoards(): Promise<Board[]>;
  createBoard(input: CreateBoardInput): Promise<Board>;
  getSnapshot(boardId: BoardId): Promise<BoardSnapshot>;
  createNote(boardId: BoardId, input: CreateNoteInput): Promise<Note>;
  updateNote(noteId: NoteId, patch: UpdateNotePatch): Promise<Note>;
  deleteNote(noteId: NoteId): Promise<void>;
}
