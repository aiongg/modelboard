import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { addTasks, dropTasks } from '../migrations/0012_tasks.ts';

/** SQLite's 0012 with the baseline's types: text that compares by bytes, 8-byte reals. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await addTasks(db, sql`text collate "C"`, 'double precision');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await dropTasks(db);
}
