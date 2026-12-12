import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { createGithubSummaries } from '../migrations/0010_github_summaries.ts';

/** SQLite's 0010 with text that compares by bytes, as in the baseline. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await createGithubSummaries(db, sql`text collate "C"`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('github_summaries').execute();
}
