import type { Kysely, RawBuilder } from 'kysely';

/**
 * One model-written summary per issue or PR, replaced when the user asks for a new one.
 * `content_key` is what the item looked like when it was written (update time, and a PR's head),
 * so a changed item shows its summary as out of date. `repo` is lowercase.
 */
export const createGithubSummaries = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
): Promise<void> => {
  await db.schema
    .createTable('github_summaries')
    .addColumn('repo', text, (c) => c.notNull())
    .addColumn('number', 'integer', (c) => c.notNull())
    .addColumn('content_key', text, (c) => c.notNull())
    .addColumn('text', text, (c) => c.notNull())
    .addColumn('model', text, (c) => c.notNull())
    .addColumn('created_at', text, (c) => c.notNull())
    .addPrimaryKeyConstraint('github_summaries_pk', ['repo', 'number'])
    .execute();
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await createGithubSummaries(db, 'text');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('github_summaries').execute();
}
