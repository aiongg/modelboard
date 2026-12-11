import { BoardItem, WorkspaceId } from '@modelboard/shared';
import type { AgentId, BoardId, ItemId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { BoardItemRepository, LocatedItem } from '../../domain/ports.ts';
import type { BoardItemsTable, Database } from '../db/schema.ts';

/** Parsing validates `data` against the kind's schema. */
const toEntity = (row: Selectable<BoardItemsTable>): BoardItem =>
  BoardItem.parse({
    id: row.id,
    boardId: row.board_id,
    kind: row.kind,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    z: row.z,
    data: JSON.parse(row.data) as unknown,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

const toRow = (item: BoardItem): BoardItemsTable => ({
  id: item.id,
  board_id: item.boardId,
  kind: item.kind,
  x: item.x,
  y: item.y,
  width: item.width,
  height: item.height,
  z: item.z,
  data: JSON.stringify(BoardItem.parse(item).data),
  agent_id: item.kind === 'agent' ? item.data.agentId : null,
  created_at: item.createdAt,
  updated_at: item.updatedAt,
});

export class KyselyBoardItemRepository implements BoardItemRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async listByWorkspace(workspaceId: WorkspaceId): Promise<BoardItem[]> {
    const rows = await this.db
      .selectFrom('board_items')
      .innerJoin('boards', 'boards.id', 'board_items.board_id')
      .selectAll('board_items')
      .where('boards.workspace_id', '=', workspaceId)
      .orderBy('board_items.z')
      .orderBy('board_items.created_at')
      .orderBy('board_items.id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: ItemId): Promise<LocatedItem | undefined> {
    const row = await this.db
      .selectFrom('board_items')
      .innerJoin('boards', 'boards.id', 'board_items.board_id')
      .selectAll('board_items')
      .select('boards.workspace_id')
      .where('board_items.id', '=', id)
      .executeTakeFirst();
    return row && { item: toEntity(row), workspaceId: WorkspaceId.parse(row.workspace_id) };
  }

  async findByAgent(agentId: AgentId): Promise<LocatedItem | undefined> {
    const row = await this.db
      .selectFrom('board_items')
      .innerJoin('boards', 'boards.id', 'board_items.board_id')
      .selectAll('board_items')
      .select('boards.workspace_id')
      .where('board_items.agent_id', '=', agentId)
      .executeTakeFirst();
    return row && { item: toEntity(row), workspaceId: WorkspaceId.parse(row.workspace_id) };
  }

  async maxZ(boardId: BoardId): Promise<number | null> {
    const row = await this.db
      .selectFrom('board_items')
      .select((eb) => eb.fn.max('z').as('max'))
      .where('board_id', '=', boardId)
      .executeTakeFirst();
    return row?.max ?? null;
  }

  async insert(item: BoardItem): Promise<void> {
    await this.db.insertInto('board_items').values(toRow(item)).execute();
  }

  async update(item: BoardItem): Promise<void> {
    const row = toRow(item);
    await this.db
      .updateTable('board_items')
      .set({
        x: row.x,
        y: row.y,
        width: row.width,
        height: row.height,
        z: row.z,
        data: row.data,
        updated_at: row.updated_at,
      })
      .where('id', '=', row.id)
      .execute();
  }

  async delete(id: ItemId): Promise<void> {
    await this.db.deleteFrom('board_items').where('id', '=', id).execute();
  }
}
