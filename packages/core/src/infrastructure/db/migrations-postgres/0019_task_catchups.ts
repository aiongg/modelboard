import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { createTaskCatchups } from '../migrations/0019_task_catchups.ts';

/** SQLite's 0019 with text that compares by bytes, as in the baseline. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await createTaskCatchups(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('task_catchups').execute();
}
