import type { Board, BoardId, Note, NoteId, Timestamp } from '@modelboard/shared';

export interface BoardRepository {
  /** Oldest first. */
  list(): Promise<Board[]>;
  findById(id: BoardId): Promise<Board | undefined>;
  insert(board: Board): Promise<void>;
}

export interface NoteRepository {
  /** Ordered by createdAt. */
  listByBoard(boardId: BoardId): Promise<Note[]>;
  findById(id: NoteId): Promise<Note | undefined>;
  insert(note: Note): Promise<void>;
  update(note: Note): Promise<void>;
  /** Succeeds when the note does not exist. */
  delete(id: NoteId): Promise<void>;
}

export interface Repositories {
  boards: BoardRepository;
  notes: NoteRepository;
}

export interface TransactionRunner {
  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T>;
}

export interface Clock {
  now(): Timestamp;
}
