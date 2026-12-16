import type { Kysely } from 'kysely';

/**
 * The background jobs of an agent's live session with their details (kind, description, start,
 * tool call), as a JSON array; null for none. Releases before it count jobs only, in
 * `background_jobs`. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').addColumn('background_tasks', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('background_tasks').execute();
}
