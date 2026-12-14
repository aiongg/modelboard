import type { Kysely, RawBuilder } from 'kysely';

/**
 * One catch-up per task: the curated text at the top of its right panel. `covers` is the refresh
 * cursor as JSON (per chat, the time of the last transcript entry read; and the time after which
 * sub-task changes and cards are read). `refresh_started_at` is set while a refresh runs.
 */
export const createTaskCatchups = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('task_catchups')
    .addColumn('task_id', text, (c) => c.primaryKey().references('tasks.id').onDelete('cascade'))
    .addColumn('text', text, (c) => c.notNull().defaultTo(''))
    .addColumn('updated_at', text)
    .addColumn('updated_by', text)
    .addColumn('covers', text, (c) => c.notNull().defaultTo('{}'))
    .addColumn('refresh_started_at', text)
    .addColumn('refresh_error', text)
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await createTaskCatchups(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('task_catchups').execute();
}
