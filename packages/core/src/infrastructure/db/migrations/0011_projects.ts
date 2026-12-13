import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Workspaces are called projects: `workspaces` becomes `projects` and each `workspace_id` becomes
 * `project_id`.
 *
 * Workers that started on an earlier release keep running across the deploy and read this
 * database with their release's names. So that they keep working, `workspace_id` stays as a
 * generated copy of `project_id` and `workspaces` as a view of `projects`, both read-only. Workers
 * only read these: they write agent runtime fields and transcripts, never projects, boards or
 * new agents. A later release drops both, once no worker can predate this migration.
 */
export const renameToProjects = async (
  db: Kysely<unknown>,
  dialect: 'sqlite' | 'postgres',
): Promise<void> => {
  await db.schema.alterTable('workspaces').renameTo('projects').execute();
  for (const table of ['boards', 'agents']) {
    await db.schema.alterTable(table).renameColumn('workspace_id', 'project_id').execute();
  }
  await db.schema.dropIndex('agents_workspace_id_created_at').execute();
  await db.schema
    .createIndex('agents_project_id_created_at')
    .on('agents')
    .columns(['project_id', 'created_at'])
    .execute();
  if (dialect === 'postgres') {
    // PostgreSQL names constraints after their table and columns, and renames don't follow.
    for (const [table, from, to] of [
      ['projects', 'workspaces_pkey', 'projects_pkey'],
      ['projects', 'workspaces_path_key', 'projects_path_key'],
      ['boards', 'boards_workspace_id_key', 'boards_project_id_key'],
      ['boards', 'boards_workspace_id_fkey', 'boards_project_id_fkey'],
      ['agents', 'agents_workspace_id_fkey', 'agents_project_id_fkey'],
    ] as const) {
      await sql`alter table ${sql.table(table)} rename constraint ${sql.id(from)} to ${sql.id(to)}`.execute(
        db,
      );
    }
  }

  for (const table of ['boards', 'agents']) {
    await db.schema
      .alterTable(table)
      .addColumn('workspace_id', 'text', (c) => {
        const generated = c.generatedAlwaysAs(sql.ref('project_id'));
        // SQLite can only add virtual generated columns; PostgreSQL only has stored ones.
        return dialect === 'postgres' ? generated.stored() : generated;
      })
      .execute();
  }
  await db.schema
    .createView('workspaces')
    .as(sql`select * from projects`)
    .execute();
};

export const renameToWorkspaces = async (
  db: Kysely<unknown>,
  dialect: 'sqlite' | 'postgres',
): Promise<void> => {
  await db.schema.dropView('workspaces').execute();
  for (const table of ['boards', 'agents']) {
    await db.schema.alterTable(table).dropColumn('workspace_id').execute();
  }
  if (dialect === 'postgres') {
    for (const [table, from, to] of [
      ['projects', 'projects_pkey', 'workspaces_pkey'],
      ['projects', 'projects_path_key', 'workspaces_path_key'],
      ['boards', 'boards_project_id_key', 'boards_workspace_id_key'],
      ['boards', 'boards_project_id_fkey', 'boards_workspace_id_fkey'],
      ['agents', 'agents_project_id_fkey', 'agents_workspace_id_fkey'],
    ] as const) {
      await sql`alter table ${sql.table(table)} rename constraint ${sql.id(from)} to ${sql.id(to)}`.execute(
        db,
      );
    }
  }
  for (const table of ['boards', 'agents']) {
    await db.schema.alterTable(table).renameColumn('project_id', 'workspace_id').execute();
  }
  await db.schema.dropIndex('agents_project_id_created_at').execute();
  await db.schema
    .createIndex('agents_workspace_id_created_at')
    .on('agents')
    .columns(['workspace_id', 'created_at'])
    .execute();
  await db.schema.alterTable('projects').renameTo('workspaces').execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await renameToProjects(db, 'sqlite');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await renameToWorkspaces(db, 'sqlite');
}
