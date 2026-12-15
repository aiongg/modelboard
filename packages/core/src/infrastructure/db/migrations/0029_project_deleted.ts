import type { Kysely } from 'kysely';

/**
 * `deleted_at`: the owner deleted the project. Its rows stay, so closed tasks, transcripts and
 * search keep working. Portable: PostgreSQL runs it too.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('projects').addColumn('deleted_at', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('projects').dropColumn('deleted_at').execute();
}
