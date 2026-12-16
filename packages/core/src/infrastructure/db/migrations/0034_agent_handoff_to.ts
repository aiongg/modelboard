import type { Kysely } from 'kysely';

/**
 * The account a chat's next session starts on after its next handoff, set when the owner moves
 * its task to another account (`Agent.handoffTo`): JSON, or null for none. Portable: PostgreSQL
 * runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('handoff_to', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('handoff_to').execute();
}
