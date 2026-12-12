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
  const admin = new pg.Client({ connectionString: POSTGRES_URL });
  await admin.connect();
  try {
    await admin.query(`create schema ${schema}`);
  } finally {
    await admin.end();
  }
  const url = new URL(POSTGRES_URL);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const database = createDatabase({ dialect: 'postgres', url: url.toString(), poolSize: 4 });
  if (migrate) await runMigrations(database);
  return {
    ...database,
    close: async () => {
      await database.db.destroy();
      const cleanup = new pg.Client({ connectionString: POSTGRES_URL });
      await cleanup.connect();
      try {
        await cleanup.query(`drop schema ${schema} cascade`);
      } finally {
        await cleanup.end();
      }
    },
  };
};
