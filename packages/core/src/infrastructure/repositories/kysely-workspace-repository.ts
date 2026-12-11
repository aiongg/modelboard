import { Workspace } from '@modelboard/shared';
import type { WorkspaceId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { WorkspaceRepository } from '../../domain/ports.ts';
import type { Database, WorkspacesTable } from '../db/schema.ts';

const toEntity = (row: Selectable<WorkspacesTable>): Workspace =>
  Workspace.parse({
    id: row.id,
    path: row.path,
    open: row.open === 1,
    tabIndex: row.tab_index,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  });

const toRow = (w: Workspace): WorkspacesTable => ({
  id: w.id,
  path: w.path,
  open: w.open ? 1 : 0,
  tab_index: w.tabIndex,
  created_at: w.createdAt,
  last_opened_at: w.lastOpenedAt,
});

export class KyselyWorkspaceRepository implements WorkspaceRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<Workspace[]> {
    const rows = await this.db
      .selectFrom('workspaces')
      .selectAll()
      .orderBy('last_opened_at', 'desc')
      .orderBy('id')
      .execute();
    return rows.map(toEntity);
  }

  async findById(id: WorkspaceId): Promise<Workspace | undefined> {
    const row = await this.db
      .selectFrom('workspaces')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async findByPath(path: string): Promise<Workspace | undefined> {
    const row = await this.db
      .selectFrom('workspaces')
      .selectAll()
      .where('path', '=', path)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async insert(workspace: Workspace): Promise<void> {
    await this.db.insertInto('workspaces').values(toRow(workspace)).execute();
  }

  async update(workspace: Workspace): Promise<void> {
    const { id, ...fields } = toRow(workspace);
    await this.db.updateTable('workspaces').set(fields).where('id', '=', id).execute();
  }

  async maxTabIndex(): Promise<number | null> {
    const row = await this.db
      .selectFrom('workspaces')
      .select((eb) => eb.fn.max('tab_index').as('max'))
      .where('open', '=', 1)
      .executeTakeFirst();
    return row?.max ?? null;
  }
}
