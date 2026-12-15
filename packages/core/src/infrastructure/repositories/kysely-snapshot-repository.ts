import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import { snapshotTable } from '../../domain/machine-snapshot.ts';
import type { SnapshotRow, SnapshotTableName } from '../../domain/machine-snapshot.ts';
import type { SnapshotRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';
import type { KyselySearchRepository } from './kysely-search-repository.ts';

/** Rows per statement, within the parameter limit of both engines. */
const CHUNK = 200;

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/**
 * Tables and columns come from `SNAPSHOT_TABLES`, not from the caller's rows, so the generic
 * statements below name only what this release stores. Kysely sees the tables as untyped.
 */
export class KyselySnapshotRepository implements SnapshotRepository {
  readonly #db: Kysely<Record<string, Record<string, unknown>>>;

  constructor(
    db: Kysely<Database>,
    private readonly search: KyselySearchRepository,
  ) {
    this.#db = db as unknown as Kysely<Record<string, Record<string, unknown>>>;
  }

  async rows(table: SnapshotTableName): Promise<SnapshotRow[]> {
    const spec = snapshotTable(table);
    let query = this.#db.selectFrom(table).select([...spec.columns]);
    for (const key of spec.key) query = query.orderBy(key);
    return (await query.execute()) as SnapshotRow[];
  }

  async count(table: SnapshotTableName): Promise<number> {
    const row = await this.#db
      .selectFrom(table)
      .select((eb) => eb.fn.countAll().as('n'))
      .executeTakeFirst();
    return Number(row?.['n'] ?? 0);
  }

  async outboxSeq(): Promise<number> {
    // The sequence outlives acked rows; the table alone would forget them.
    const given = await sql<{ seq: number }>`
      select seq from sqlite_sequence where name = 'outbox'
    `
      .execute(this.#db)
      .then((r) => r.rows[0]?.seq ?? 0)
      .catch(() => 0);
    const last = await this.#db
      .selectFrom('outbox')
      .select((eb) => eb.fn.max('seq').as('seq'))
      .executeTakeFirst();
    return Math.max(given, Number(last?.['seq'] ?? 0));
  }

  async schemaVersion(): Promise<number> {
    const { rows } = await sql<{ n: number }>`select count(*) as n from kysely_migration`.execute(
      this.#db,
    );
    return Number(rows[0]?.n ?? 0);
  }

  async existing(table: SnapshotTableName, rows: readonly SnapshotRow[]): Promise<SnapshotRow[]> {
    const spec = snapshotTable(table);
    const [first] = spec.key;
    if (first === undefined) return [];
    const found: SnapshotRow[] = [];
    for (const part of chunks(rows, CHUNK)) {
      const values = [...new Set(part.map((r) => r[first]))] as string[];
      found.push(
        ...((await this.#db
          .selectFrom(table)
          .select([...spec.columns])
          .where(first, 'in', values)
          .execute()) as SnapshotRow[]),
      );
    }
    return found;
  }

  async insert(table: SnapshotTableName, rows: readonly SnapshotRow[]): Promise<void> {
    const { columns } = snapshotTable(table);
    for (const part of chunks(rows, CHUNK)) {
      // A column the machine's release lacks stays out, so the table's default applies.
      const present = columns.filter((c) => part.every((r) => r[c] !== undefined));
      await this.#db
        .insertInto(table)
        .values(part.map((row) => Object.fromEntries(present.map((c) => [c, row[c]]))))
        .execute();
    }
    // Search documents come with the rows, as for rows the repositories write.
    for (const row of rows) {
      const id = String(row['id']);
      if (table === 'tasks') await this.search.reindexTask(id);
      else if (table === 'board_items') await this.search.reindexItem(id);
      else if (table === 'agents') await this.search.reindexAgent(id);
    }
  }

  async setColumn(
    table: SnapshotTableName,
    column: string,
    values: readonly { id: string; value: unknown }[],
  ): Promise<void> {
    if (!snapshotTable(table).columns.includes(column)) throw new Error(`No column ${column}`);
    for (const { id, value } of values) {
      await this.#db
        .updateTable(table)
        .set({ [column]: value })
        .where('id', '=', id)
        .execute();
    }
  }
}
