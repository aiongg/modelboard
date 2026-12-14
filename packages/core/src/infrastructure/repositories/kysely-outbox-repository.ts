import type { Kysely } from 'kysely';
import type { OutboxOp, OutboxRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

export class KyselyOutboxRepository implements OutboxRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async after(seq: number, limit: number): Promise<OutboxOp[]> {
    const rows = await this.db
      .selectFrom('outbox')
      .selectAll()
      .where('seq', '>', seq)
      .orderBy('seq')
      .limit(limit)
      .execute();
    return rows.map((r) => ({
      ...r,
      row: r.row === null ? null : (JSON.parse(r.row) as Record<string, unknown>),
    }));
  }

  async ack(upTo: number): Promise<void> {
    await this.db.deleteFrom('outbox').where('seq', '<=', upTo).execute();
  }
}
