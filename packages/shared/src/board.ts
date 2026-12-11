import { z } from 'zod';
import { BoardId, WorkspaceId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/** Each workspace has exactly one board, created with it. */
export const Board = z.object({
  id: BoardId,
  workspaceId: WorkspaceId,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Board = z.infer<typeof Board>;
