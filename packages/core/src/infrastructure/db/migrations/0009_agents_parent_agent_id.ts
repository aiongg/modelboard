import type { Kysely } from 'kysely';

/**
 * Deleting an agent sets `parent_agent_id` to null in its pickups; the index keeps that from
 * scanning every agent. Portable: the PostgreSQL migrations run it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createIndex('agents_parent_agent_id')
    .on('agents')
    .column('parent_agent_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('agents_parent_agent_id').execute();
}
