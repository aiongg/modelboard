import type { KyselySearchRepository } from './kysely-search-repository.ts';
import { BoardItem, ProjectId } from '@modelboard/shared';
import type { BoardId, ItemId, ItemKind, TaskId, Timestamp } from '@modelboard/shared';
import type { Insertable, Kysely, Selectable } from 'kysely';
import type { BoardItemRepository, LocatedItem } from '../../domain/ports.ts';
import type { BoardItemsTable, Database } from '../db/schema.ts';

/** Where rows that cannot be read are reported; a pino logger fits. */
export interface RepositoryLogger {
  warn(details: object, message: string): void;
}

export const consoleLogger: RepositoryLogger = {
  warn: (details, message) => {
    console.warn(message, details);
  },
};

const rowFields = (row: Selectable<BoardItemsTable>) => ({
  id: row.id,
  boardId: row.board_id,
  kind: row.kind,
  x: row.x,
  y: row.y,
  width: row.width,
  height: row.height,
  z: row.z,
  data: JSON.parse(row.data) as unknown,
  taskId: row.task_id,
  pinned: row.pinned === 1,
  sourceSessionId: row.source_session_id,
  supersedesId: row.supersedes_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Items already reported as unreadable in this process, so each is logged once. */
const reported = new Set<string>();

const toRow = (item: BoardItem): Insertable<BoardItemsTable> => ({
  id: item.id,
  board_id: item.boardId,
  kind: item.kind,
  x: item.x,
  y: item.y,
  width: item.width,
  height: item.height,
  z: item.z,
  data: JSON.stringify(BoardItem.parse(item).data),
  task_id: item.taskId,
  pinned: item.pinned ? 1 : 0,
  source_session_id: item.sourceSessionId,
  supersedes_id: item.supersedesId,
  created_at: item.createdAt,
  updated_at: item.updatedAt,
});

export class KyselyBoardItemRepository implements BoardItemRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger: RepositoryLogger = consoleLogger,
    private readonly search?: KyselySearchRepository,
  ) {}

  /**
   * The row as an item, or undefined when it does not parse. A process on an earlier release
   * (a worker kept running across a deploy) meets item kinds and fields it does not know; it
   * leaves those items out of listings instead of failing them.
   */
  #readable(row: Selectable<BoardItemsTable>): BoardItem | undefined {
    const parsed = BoardItem.safeParse(rowFields(row));
    if (parsed.success) return parsed.data;
    if (!reported.has(row.id)) {
      reported.add(row.id);
      this.logger.warn(
        { itemId: row.id, kind: row.kind, issues: parsed.error.issues.slice(0, 3) },
        'Skipping a board item this release cannot read',
      );
    }
    return undefined;
  }

  async listByProject(projectId: ProjectId, withCards = false): Promise<BoardItem[]> {
    let query = this.db
      .selectFrom('board_items')
      .innerJoin('boards', 'boards.id', 'board_items.board_id')
      .selectAll('board_items')
      .where('boards.project_id', '=', projectId);
    if (!withCards) query = query.where('board_items.task_id', 'is', null);
    const rows = await query
      .orderBy('board_items.z')
      .orderBy('board_items.created_at')
      .orderBy('board_items.id')
      .execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async listByTasks(taskIds: readonly TaskId[], kinds?: readonly ItemKind[]): Promise<BoardItem[]> {
    if (taskIds.length === 0 || kinds?.length === 0) return [];
    let query = this.db.selectFrom('board_items').selectAll().where('task_id', 'in', taskIds);
    if (kinds) query = query.where('kind', 'in', kinds);
    const rows = await query.orderBy('created_at').orderBy('id').execute();
    return rows.flatMap((row) => this.#readable(row) ?? []);
  }

  async findById(id: ItemId): Promise<LocatedItem | undefined> {
    const row = await this.db
      .selectFrom('board_items')
      .innerJoin('boards', 'boards.id', 'board_items.board_id')
      .selectAll('board_items')
      .select('boards.project_id')
      .where('board_items.id', '=', id)
      .executeTakeFirst();
    // An item this release cannot read is not found.
    const item = row && this.#readable(row);
    return item && { item, projectId: ProjectId.parse(row.project_id) };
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
    await this.#reindex(item.id, item.taskId);
  }

  async update(item: BoardItem): Promise<void> {
    const row = toRow(item);
    const before = await this.db
      .selectFrom('board_items')
      .select('task_id')
      .where('id', '=', item.id)
      .executeTakeFirst();
    await this.db
      .updateTable('board_items')
      .set({
        x: row.x,
        y: row.y,
        width: row.width,
        height: row.height,
        z: row.z,
        data: row.data,
        task_id: row.task_id,
        pinned: row.pinned,
        source_session_id: row.source_session_id,
        supersedes_id: row.supersedes_id,
        updated_at: row.updated_at,
      })
      .where('id', '=', row.id)
      .execute();
    await this.#reindex(item.id, item.taskId);
    // The card's text leaves the task it moved from.
    if (before?.task_id && before.task_id !== item.taskId)
      await this.search?.reindexTask(before.task_id);
  }

  async setCreatedAt(createdAt: ReadonlyMap<ItemId, Timestamp>): Promise<void> {
    for (const [id, at] of createdAt) {
      await this.db
        .updateTable('board_items')
        .set({ created_at: at })
        .where('id', '=', id)
        .execute();
    }
  }

  async moveToTask(from: TaskId, to: TaskId, updatedAt: Timestamp): Promise<void> {
    await this.db
      .updateTable('board_items')
      .set({ task_id: to, updated_at: updatedAt })
      .where('task_id', '=', from)
      .execute();
    if (!this.search) return;
    await this.search.moveCards(from, to);
    await this.search.reindexTask(from);
    await this.search.reindexTask(to);
  }

  async delete(id: ItemId): Promise<void> {
    const taskId = await this.db
      .selectFrom('board_items')
      .select('task_id')
      .where('id', '=', id)
      .executeTakeFirst();
    await this.db.deleteFrom('board_items').where('id', '=', id).execute();
    await this.#reindex(id, taskId?.task_id ?? null);
  }

  /** A card's own document, and its task's (which holds the notes' text). */
  async #reindex(id: ItemId, taskId: TaskId | string | null): Promise<void> {
    if (!this.search) return;
    if (taskId === null) {
      await this.search.removeItem(id);
      return;
    }
    await this.search.reindexItem(id);
    await this.search.reindexTask(taskId);
  }
}
