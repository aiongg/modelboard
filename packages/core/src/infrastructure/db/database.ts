import BetterSqlite3 from 'better-sqlite3';
import { Kysely, PostgresDialect, SqliteDialect } from 'kysely';
import pg from 'pg';
import type { Database } from './schema.ts';

export type DatabaseDialect = 'sqlite' | 'postgres';

/**
 * A local SQLite file, or a PostgreSQL server. The URL holds the password: never log it. TLS and
 * other connection settings go in its query (`sslmode=require`, `sslrootcert=<file>`).
 */
export type DatabaseConfig =
  | { dialect: 'sqlite'; path: string }
  | { dialect: 'postgres'; url: string; poolSize?: number | undefined };

export interface AppDatabase {
  db: Kysely<Database>;
  dialect: DatabaseDialect;
}

export interface DatabaseOptions {
  /** Hears about errors of idle pooled connections, which would otherwise end the process. */
  onPoolError?: (err: Error) => void;
}

export const isPostgresUrl = (url: string): boolean => /^postgres(ql)?:\/\//.test(url);

/** For logs: the SQLite path, or the server and database name without the credentials. */
export const databaseLabel = (config: DatabaseConfig): string => {
  if (config.dialect === 'sqlite') return config.path;
  try {
    const url = new URL(config.url);
    return `postgres://${url.host}${url.pathname}`;
  } catch {
    return 'postgres';
  }
};

const INT8_OID = 20;
const NUMERIC_OID = 1700;

/**
 * The schema keeps numbers within 2^53, so 64-bit integers (token counts, `count(*)`) and numerics
 * (`sum` of a bigint) come back as numbers, as SQLite returns them. Scoped to this pool.
 */
const numberTypes = (): pg.TypeOverrides => {
  const types = new pg.TypeOverrides();
  types.setTypeParser(INT8_OID, Number);
  types.setTypeParser(NUMERIC_OID, Number);
  return types;
};

const sqlite = (path: string): Kysely<Database> => {
  const database = new BetterSqlite3(path);
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.pragma('busy_timeout = 5000');
  return new Kysely<Database>({ dialect: new SqliteDialect({ database }) });
};

const postgres = (
  url: string,
  poolSize: number | undefined,
  options: DatabaseOptions,
): Kysely<Database> => {
  if (!isPostgresUrl(url)) throw new Error('A PostgreSQL URL starts with postgres://');
  const pool = new pg.Pool({
    connectionString: url,
    ...(poolSize !== undefined && { max: poolSize }),
    types: numberTypes(),
  });
  pool.on('error', (err) => {
    if (options.onPoolError) options.onPoolError(err);
    else console.error('PostgreSQL connection error:', err.message);
  });
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
};

/**
 * Whether the engine rolled the transaction back because it conflicted with a concurrent one
 * (PostgreSQL's serialization failure or deadlock), so running it again can succeed.
 */
export const isTransactionConflict = (err: unknown): boolean => {
  const code = err instanceof Error && 'code' in err ? err.code : undefined;
  return code === '40001' || code === '40P01';
};

/** Whether SQLite refused a lock because another connection holds it. */
export const isSqliteBusy = (err: unknown): boolean =>
  err instanceof Error && 'code' in err && err.code === 'SQLITE_BUSY';

/** Only this module knows the SQL engines' drivers. */
export const createDatabase = (
  config: DatabaseConfig,
  options: DatabaseOptions = {},
): AppDatabase => ({
  db:
    config.dialect === 'sqlite'
      ? sqlite(config.path)
      : postgres(config.url, config.poolSize, options),
  dialect: config.dialect,
});
