import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { createHandoffGuards } from '../migrations/0042_handoff_guards.ts';

/** SQLite's 0042 with text that compares by bytes, as in the baseline. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await createHandoffGuards(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('held_messages').execute();
  await db.schema.dropTable('handoff_guards').execute();
}
