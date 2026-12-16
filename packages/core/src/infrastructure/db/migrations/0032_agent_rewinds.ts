import type { Kysely } from 'kysely';

/**
 * The chat's rewinds to one of the owner's messages: a JSON array of `AgentRewind`, oldest
 * first, or null for none. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('rewinds', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('rewinds').execute();
}
