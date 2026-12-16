import type { Kysely } from 'kysely';

/**
 * The owner's project folders. A deleted folder stays as a row, so a repeated create is a no-op
 * and late moves resolve. Entries carry no foreign key to `projects`: they may name projects of
 * paired machines. Positions are fractional, so they are double precision. Portable:
 * PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_folders')
    .addColumn('id', 'text', (c) => c.primaryKey())
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('parent_id', 'text')
    .addColumn('position', 'double precision', (c) => c.notNull())
    .addColumn('deleted', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'text', (c) => c.notNull())
    .addColumn('updated_at', 'text', (c) => c.notNull())
    .execute();
  await db.schema
    .createTable('project_folder_entries')
    .addColumn('project_id', 'text', (c) => c.primaryKey())
    .addColumn('folder_id', 'text')
    .addColumn('position', 'double precision', (c) => c.notNull())
    .addColumn('updated_at', 'text', (c) => c.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_folder_entries').execute();
  await db.schema.dropTable('project_folders').execute();
}
