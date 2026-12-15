import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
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

  async append(op: {
    tbl: string;
    op: string;
    key: string;
    row: Record<string, unknown>;
  }): Promise<void> {
    const schema = await sql<{ n: number }>`select count(*) as n from kysely_migration`.execute(
      this.db,
    );
    await this.db
      .insertInto('outbox')
      .values({
        id: randomUUID(),
        tbl: op.tbl,
        op: op.op,
        key: op.key,
        row: JSON.stringify(op.row),
        schema: schema.rows[0]?.n ?? 0,
        at: new Date().toISOString(),
      })
      .execute();
  }
}
