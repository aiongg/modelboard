import type { Kysely } from 'kysely';

/**
 * The chat and message a fork was made from: a JSON `AgentForkedFrom`, or null for a chat that
 * is no fork. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('forked_from', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('forked_from').execute();
}
