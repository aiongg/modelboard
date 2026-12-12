import { defaultItemSize } from '@modelboard/shared';
import type {
  BoardId,
  BoardItem,
  CreateBoardItemInput,
  ItemId,
  UpdateBoardItemPatch,
} from '@modelboard/shared';
import { applyItemPatch, buildCreatedItem, nextZ } from '../domain/board-item.ts';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import type { CoreDeps } from './deps.ts';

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
        return { item: existing.item, created: false, workspaceId: existing.workspaceId };
      }
      if (!board) throw new NotFoundError('board', boardId);
      const size = defaultItemSize(input.kind, settings.windowSize);
      const item = buildCreatedItem(boardId, input, size, nextZ(maxZ), clock.now());
      await r.items.insert(item);
      return { item, created: true, workspaceId: board.workspaceId };
    });
    if (result.created) {
      events.publish(result.workspaceId, { type: 'board.item_upserted', item: result.item });
    }
    return { item: result.item, created: result.created };
  },

  updateItem: async (id: ItemId, patch: UpdateBoardItemPatch): Promise<BoardItem> => {
    const { item, workspaceId } = await tx.run(async (r) => {
      const existing = await r.items.findById(id);
      if (!existing) throw new NotFoundError('item', id);
      const updated = applyItemPatch(existing.item, patch, clock.now());
      await r.items.update(updated);
      return { item: updated, workspaceId: existing.workspaceId };
    });
    events.publish(workspaceId, { type: 'board.item_upserted', item });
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
    if (deleted) events.publish(deleted.workspaceId, { type: 'board.item_deleted', itemId: id });
    return deleted?.item;
  },
});

export type ItemUseCases = ReturnType<typeof makeItemUseCases>;
