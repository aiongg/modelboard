import { defaultItemSize } from '@modelboard/shared';
import type {
  BoardId,
  BoardItem,
  CreateBoardItemInput,
  ItemId,
  ProjectId,
  TaskId,
  UpdateBoardItemPatch,
} from '@modelboard/shared';
import { applyItemPatch, buildCreatedItem, itemUpserted, nextZ } from '../domain/board-item.ts';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

/** A card's task must be a task of the item's project. */
const checkCardTask = async (
  r: Repositories,
  taskId: TaskId | null | undefined,
  projectId: ProjectId,
): Promise<void> => {
  if (taskId === null || taskId === undefined) return;
  const task = await r.tasks.findById(taskId);
  if (task?.projectId !== projectId) {
    throw new InvalidInputError(`Task ${taskId} is not a task of this project`);
  }
};

export const makeItemUseCases = ({ tx, clock, events }: CoreDeps) => ({
  /** Idempotent on id within a board; the same id on another board is a conflict. */
  createItem: async (
    boardId: BoardId,
    input: CreateBoardItemInput,
  ): Promise<{ item: BoardItem; created: boolean }> => {
    const result = await tx.run(async (r) => {
      const [board, existing, maxZ, settings] = await Promise.all([
        r.boards.findById(boardId),
        r.items.findById(input.id),
        r.items.maxZ(boardId),
        r.settings.get(),
      ]);
      if (existing) {
        if (existing.item.boardId !== boardId) {
          throw new ConflictError('item', input.id, 'id already used on another board');
        }
        return { item: existing.item, created: false, projectId: existing.projectId };
      }
      if (!board) throw new NotFoundError('board', boardId);
      await checkCardTask(r, input.taskId, board.projectId);
      const size = defaultItemSize(input.kind, settings.windowSize);
      const item = buildCreatedItem(boardId, input, size, nextZ(maxZ), clock.now());
      await r.items.insert(item);
      return { item, created: true, projectId: board.projectId };
    });
    if (result.created) {
      for (const event of itemUpserted(result.item)) events.publish(result.projectId, event);
    }
    return { item: result.item, created: result.created };
  },

  updateItem: async (id: ItemId, patch: UpdateBoardItemPatch): Promise<BoardItem> => {
    const { item, before, projectId } = await tx.run(async (r) => {
      const existing = await r.items.findById(id);
      if (!existing) throw new NotFoundError('item', id);
      await checkCardTask(r, patch.taskId, existing.projectId);
      const updated = applyItemPatch(existing.item, patch, clock.now());
      await r.items.update(updated);
      return { item: updated, before: existing.item, projectId: existing.projectId };
    });
    for (const event of itemUpserted(item, before)) events.publish(projectId, event);
    return item;
  },

  /** Returns the deleted item, or undefined when it was already gone. */
  deleteItem: async (id: ItemId): Promise<BoardItem | undefined> => {
    const deleted = await tx.run(async (r) => {
      const existing = await r.items.findById(id);
      if (!existing) return undefined;
      await r.items.delete(id);
      return existing;
    });
    if (deleted) events.publish(deleted.projectId, { type: 'board.item_deleted', itemId: id });
    return deleted?.item;
  },
});

export type ItemUseCases = ReturnType<typeof makeItemUseCases>;
