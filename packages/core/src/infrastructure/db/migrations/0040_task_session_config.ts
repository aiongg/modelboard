import type { Kysely } from 'kysely';

/**
 * The model and effort a task's first session starts with (`task_create`, `task_update`). Null:
 * the starter's. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('tasks').addColumn('session_model', 'text').execute();
  await db.schema.alterTable('tasks').addColumn('session_effort', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('tasks').dropColumn('session_effort').execute();
  await db.schema.alterTable('tasks').dropColumn('session_model').execute();
}
