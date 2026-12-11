import { z } from 'zod';
import { BoardId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const BOARD_NAME_MAX = 200;

export const Board = z.object({
  id: BoardId,
  name: z.string().min(1).max(BOARD_NAME_MAX),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Board = z.infer<typeof Board>;

export const CreateBoardInput = z.object({
  id: BoardId,
  name: z.string().trim().min(1).max(BOARD_NAME_MAX),
});
export type CreateBoardInput = z.infer<typeof CreateBoardInput>;
