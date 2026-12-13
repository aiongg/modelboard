import { z } from 'zod';
import { BoardId, ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/** Each project has exactly one board, created with it. */
export const Board = z.object({
  id: BoardId,
  projectId: ProjectId,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Board = z.infer<typeof Board>;
