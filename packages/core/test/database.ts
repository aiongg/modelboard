import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createDatabase, runMigrations } from '../src/index.ts';
import type { AppDatabase, DatabaseDialect } from '../src/index.ts';

/** A PostgreSQL server for tests, e.g. `postgres://postgres:test@127.0.0.1:54329/postgres`. */
const POSTGRES_URL = process.env['TEST_DATABASE_URL'] ?? '';

/** SQLite always; PostgreSQL when TEST_DATABASE_URL is set. For `describe.each`. */
export const testDialects: readonly DatabaseDialect[] = POSTGRES_URL
  ? ['sqlite', 'postgres']
  : ['sqlite'];

const withAdmin = async <T>(work: (client: pg.Client) => Promise<T>): Promise<T> => {
  const client = new pg.Client({ connectionString: POSTGRES_URL });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
};

/**
 * Migrating reads the catalog of every schema on the server, which fails while a test file
 * running beside it drops its schema. Migrations hold this advisory lock shared, drops alone.
 */
const SCHEMA_DROP_LOCK = 72_401_318;

const whileNoSchemaDrops = <T>(work: () => Promise<T>): Promise<T> =>
  withAdmin(async (client) => {
    await client.query('select pg_advisory_lock_shared($1)', [SCHEMA_DROP_LOCK]);
    return work();
  });

export interface TestDatabase extends AppDatabase {
  /** Closes the connections and, on PostgreSQL, drops the database's schema. */
  close(): Promise<void>;
}

/**
 * An empty database of `dialect`, migrated unless `migrate` is false: SQLite in memory, or a
 * schema of its own on the TEST_DATABASE_URL server, so tests can run side by side.
 */
export const openTestDatabase = async (
  dialect: DatabaseDialect = 'sqlite',
  { migrate = true }: { migrate?: boolean } = {},
): Promise<TestDatabase> => {
  if (dialect === 'sqlite') {
    const database = createDatabase({ dialect: 'sqlite', path: ':memory:' });
    if (migrate) await runMigrations(database);
    return { ...database, close: () => database.db.destroy() };
  }
  if (!POSTGRES_URL) throw new Error('PostgreSQL tests need TEST_DATABASE_URL');
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  await withAdmin((client) => client.query(`create schema ${schema}`));
  const url = new URL(POSTGRES_URL);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const database = createDatabase({ dialect: 'postgres', url: url.toString(), poolSize: 4 });
  if (migrate) await whileNoSchemaDrops(() => runMigrations(database));
  return {
    ...database,
    close: async () => {
      await database.db.destroy();
      await withAdmin(async (client) => {
        await client.query('select pg_advisory_lock($1)', [SCHEMA_DROP_LOCK]);
        await client.query(`drop schema ${schema} cascade`);
      });
    },
  };
};

/** Migrates to `target`, or the latest schema, as `openTestDatabase` does. */
export const migrateTestDatabase = (database: AppDatabase, target?: string): Promise<void> =>
  database.dialect === 'postgres'
    ? whileNoSchemaDrops(() => runMigrations(database, target))
    : runMigrations(database, target);
