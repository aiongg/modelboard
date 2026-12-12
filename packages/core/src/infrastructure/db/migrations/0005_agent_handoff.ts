import type { Kysely } from 'kysely';

/** The agent's last automatic handoff turn: when it started, and when the turn before it ended. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('handoff_turn_started_at', 'text').execute();
  await db.schema.alterTable('agents').addColumn('handoff_after_activity_at', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('handoff_after_activity_at').execute();
  await db.schema.alterTable('agents').dropColumn('handoff_turn_started_at').execute();
}
