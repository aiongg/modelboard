import type { Board, CreateBoardInput, Timestamp } from '@modelboard/shared';

export const buildBoard = (input: CreateBoardInput, now: Timestamp): Board => ({
  id: input.id,
  name: input.name,
  createdAt: now,
  updatedAt: now,
});
