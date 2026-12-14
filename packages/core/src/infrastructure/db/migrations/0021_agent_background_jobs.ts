import type { Kysely } from 'kysely';

/**
 * How many background jobs (shell commands, sub-agents, monitors) an agent's live session has
 * running, so an agent between turns that waits on them shows as working. Portable: PostgreSQL
 * runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('agents')
    .addColumn('background_jobs', 'integer', (col) => col.notNull().defaultTo(0))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agents').dropColumn('background_jobs').execute();
}
