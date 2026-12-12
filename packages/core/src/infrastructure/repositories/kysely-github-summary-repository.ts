import type { Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { GithubSummaryRepository, StoredGithubSummary } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

export class KyselyGithubSummaryRepository implements GithubSummaryRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(repo: string, numbers: readonly number[]): Promise<StoredGithubSummary[]> {
    if (numbers.length === 0) return [];
    const rows = await this.db
      .selectFrom('github_summaries')
      .selectAll()
      .where('repo', '=', repo)
      .where('number', 'in', [...numbers])
      .execute();
    return rows.map((r) => ({
      repo: r.repo,
      number: r.number,
      contentKey: r.content_key,
      text: r.text,
      model: r.model,
      createdAt: r.created_at as Timestamp,
    }));
  }

  async save(summary: StoredGithubSummary): Promise<void> {
    const values = {
      repo: summary.repo,
      number: summary.number,
      content_key: summary.contentKey,
      text: summary.text,
      model: summary.model,
      created_at: summary.createdAt,
    };
    await this.db
      .insertInto('github_summaries')
      .values(values)
      .onConflict((oc) =>
        oc.columns(['repo', 'number']).doUpdateSet({
          content_key: values.content_key,
          text: values.text,
          model: values.model,
          created_at: values.created_at,
        }),
      )
      .execute();
  }
}
