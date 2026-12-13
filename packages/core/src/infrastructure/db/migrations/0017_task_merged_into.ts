import type { Kysely } from 'kysely';

/**
 * Records the task a merged task went into, so its links lead there. Portable: PostgreSQL runs
 * it too. Workers on earlier releases read tasks by named columns and write them without
 * `merged_into`, which keeps its value.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('tasks').addColumn('merged_into', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('tasks').dropColumn('merged_into').execute();
}
