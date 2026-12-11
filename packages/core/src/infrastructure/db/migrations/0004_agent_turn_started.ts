import type { Kysely } from 'kysely';

/** When an agent's current or last turn started, so clients can show how long it has run. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('turn_started_at', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('turn_started_at').execute();
}
