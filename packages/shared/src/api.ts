import { z } from 'zod';
import { Board } from './board.ts';
import type { BoardId, NoteId } from './ids.ts';
import { Note } from './note.ts';

/**
 * HTTP contract between web and server. Request bodies use the input schemas
 * in board.ts / note.ts; responses use the schemas below. Every endpoint is
 * safe to retry: creates are idempotent on the client-supplied id, PATCH
 * carries absolute values, DELETE of a missing note succeeds.
 */
export const apiPaths = {
  health: () => '/api/health',
  boards: () => '/api/boards',
  board: (boardId: BoardId) => `/api/boards/${boardId}`,
  boardNotes: (boardId: BoardId) => `/api/boards/${boardId}/notes`,
  note: (noteId: NoteId) => `/api/notes/${noteId}`,
} as const;

export const HealthResponse = z.object({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof HealthResponse>;

/** GET /api/boards */
export const ListBoardsResponse = z.object({ boards: z.array(Board) });
export type ListBoardsResponse = z.infer<typeof ListBoardsResponse>;

/** POST /api/boards → 201 (created) or 200 (same id already existed) */
export const BoardResponse = z.object({ board: Board });
export type BoardResponse = z.infer<typeof BoardResponse>;

/** GET /api/boards/:boardId */
export const BoardSnapshotResponse = z.object({ board: Board, notes: z.array(Note) });
export type BoardSnapshotResponse = z.infer<typeof BoardSnapshotResponse>;

/** POST /api/boards/:boardId/notes → 201 or 200; PATCH /api/notes/:noteId → 200. DELETE → 204. */
export const NoteResponse = z.object({ note: Note });
export type NoteResponse = z.infer<typeof NoteResponse>;

export const API_ERROR_CODES = ['validation_failed', 'not_found', 'conflict', 'internal'] as const;
export const ApiErrorCode = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;

/** Body of every non-2xx response. */
export const ApiErrorBody = z.object({
  error: z.object({
    code: ApiErrorCode,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
