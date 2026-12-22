import type { Kysely } from 'kysely';

/**
 * How many permission requests and questions of an agent's live session wait on the owner. The
 * status can't tell: a background sub-agent's prompt waits while the main thread's turns start
 * and end. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('agents')
    .addColumn('waiting_prompts', 'integer', (col) => col.notNull().defaultTo(0))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('waiting_prompts').execute();
}
