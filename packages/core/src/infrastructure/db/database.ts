import BetterSqlite3 from 'better-sqlite3';
import { Kysely, PostgresDialect, sql, SqliteDialect } from 'kysely';
import pg from 'pg';
import { DatabaseBusyError } from '../../domain/errors.ts';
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

/** How long a statement outside `sqliteWriteTransaction` waits for the write lock, blocking. */
const SQLITE_BUSY_TIMEOUT_MS = 5000;

const sqlite = (path: string): Kysely<Database> => {
  const database = new BetterSqlite3(path);
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.pragma(`busy_timeout = ${String(SQLITE_BUSY_TIMEOUT_MS)}`);
  return new Kysely<Database>({ dialect: new SqliteDialect({ database }) });
};

/**
 * Copies the SQLite database at `from` to the new file `to` in one read transaction, so writers
 * may go on meanwhile. Opens `from` read-only.
 */
export const copySqliteDatabase = (from: string, to: string): void => {
  const database = new BetterSqlite3(from, { readonly: true, fileMustExist: true });
  try {
    database.prepare('vacuum into ?').run(to);
  } finally {
    database.close();
  }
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

/**
 * Whether SQLite refused a lock because another connection holds it, or (SQLITE_BUSY_SNAPSHOT)
 * because a transaction that read first tried to write after another connection committed.
 */
export const isSqliteBusy = (err: unknown): boolean =>
  err instanceof Error &&
  'code' in err &&
  typeof err.code === 'string' &&
  err.code.startsWith('SQLITE_BUSY');

export interface SqliteWriteOptions {
  /** How long to keep trying for the write lock before giving up with `DatabaseBusyError`. */
  busyWaitMs?: number | undefined;
  /** Hears once about a transaction that waited long or ran again. */
  logger?: { warn(details: object, message: string): void } | undefined;
}

const SQLITE_BUSY_WAIT_MS = 10_000;
/** A wait for the write lock this long or longer is logged. */
const SQLITE_SLOW_LOCK_MS = 1000;
const busyBackoffMs = (attempt: number): number => 2 + Math.random() * Math.min(50, 2 ** attempt);

const BUSY = Symbol('busy');

/** Takes the write lock, or returns false at once when another connection holds it. */
const beginImmediate = async (conn: Kysely<Database>): Promise<boolean> => {
  await sql`pragma busy_timeout = 0`.execute(conn);
  try {
    await sql`begin immediate`.execute(conn);
    return true;
  } catch (err) {
    if (isSqliteBusy(err)) return false;
    throw err;
  } finally {
    await sql.raw(`pragma busy_timeout = ${String(SQLITE_BUSY_TIMEOUT_MS)}`).execute(conn);
  }
};

/**
 * Runs `work` in a `begin immediate` transaction. A deferred `begin` that reads and then writes
 * fails at once, whatever the busy timeout, when another connection committed in between; this
 * one holds the write lock from the start. The lock is retried here rather than through the busy
 * timeout, which blocks the whole process while it waits, and the connection is let go between
 * tries so this process's other queries go on. `work` runs again if it still meets a busy
 * database, so it must be safe to repeat (see `TransactionRunner`).
 */
export const sqliteWriteTransaction = async <T>(
  db: Kysely<Database>,
  work: (trx: Kysely<Database>) => Promise<T>,
  { busyWaitMs = SQLITE_BUSY_WAIT_MS, logger }: SqliteWriteOptions = {},
): Promise<T> => {
  const started = Date.now();
  let lastBusy: unknown = undefined;
  let reruns = 0;
  for (let attempt = 1; ; attempt++) {
    const outcome = await db.connection().execute(async (conn) => {
      if (!(await beginImmediate(conn))) return BUSY;
      try {
        const value = await work(conn);
        await sql`commit`.execute(conn);
        return { value };
      } catch (err) {
        await sql`rollback`.execute(conn).catch(() => undefined);
        if (!isSqliteBusy(err)) throw err;
        lastBusy = err;
        reruns++;
        return BUSY;
      }
    });
    const waitedMs = Date.now() - started;
    if (outcome !== BUSY) {
      if (waitedMs >= SQLITE_SLOW_LOCK_MS || reruns > 0) {
        logger?.warn({ waitedMs, attempts: attempt, reruns }, 'waited for the database write lock');
      }
      return outcome.value;
    }
    if (waitedMs >= busyWaitMs) {
      logger?.warn(
        { waitedMs, attempts: attempt, reruns },
        'gave up waiting for the database write lock',
      );
      throw new DatabaseBusyError(lastBusy === undefined ? undefined : { cause: lastBusy });
    }
    await new Promise((resolve) => setTimeout(resolve, busyBackoffMs(attempt)));
  }
};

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

// Outbox capture. A machine that runs agents for a hub copies the rows its workers write to the
// outbox, through triggers, so writes made by any process, of any release, are captured in commit
// order. Only SQLite: a PostgreSQL database is the hub's own and has no outbox to fill.

/** The `settings` key that holds whether capture is on; `true` as JSON while it is. */
const OUTBOX_CAPTURE_KEY = 'outbox:capture';

/** Agent columns their machine writes; the hub writes the rest and pushes them over the link. */
const AGENT_RUNTIME_COLUMNS = [
  'claude_session_id',
  'status',
  'turn_started_at',
  'background_jobs',
  'background_tasks',
  'waiting_prompts',
  'last_activity_at',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cost_usd',
  'context_used_tokens',
  'context_max_tokens',
  'handoff_turn_started_at',
  'handoff_after_activity_at',
  'handoff_manual_turn_started_at',
];

interface CaptureTrigger {
  name: string;
  table: keyof Database;
  event: 'insert' | 'update' | 'delete';
  /** For an update: fires only when the statement sets one of these columns. */
  of?: readonly string[];
  /** The outbox `op`. */
  op: string;
  /** SQL of the outbox `key`, over `new` or, for a delete, `old`. */
  key: string;
  /** For a delete, the columns of the old row it keeps; other triggers keep the whole new row. */
  oldColumns?: readonly string[];
  /** SQL of the stored row instead of the whole row, over `new` and `old`. */
  row?: string;
  /** SQL of a condition the trigger fires under. */
  when?: string;
}

/**
 * What a machine copies to the hub. Agents: `runtime` and `title` hold the whole row after an
 * update of those columns, `fresh_start` a cleared fresh start; agents are created by the hub, so
 * inserts are not captured. Marks and sessions: `insert` and `update` with the whole row. Legacy
 * entries: `delete` with the row's id and agent.
 */
const CAPTURE_TRIGGERS: readonly CaptureTrigger[] = [
  {
    name: 'outbox_agents_runtime',
    table: 'agents',
    event: 'update',
    of: AGENT_RUNTIME_COLUMNS,
    op: 'runtime',
    key: 'new.id',
  },
  {
    name: 'outbox_agents_title',
    table: 'agents',
    event: 'update',
    of: ['title'],
    op: 'title',
    key: 'new.id',
  },
  {
    // A worker's new conversation answered the chat's fresh start (`Agent.freshStart`). The row
    // keeps what it answered, so the hub clears its own only while it is still that one.
    name: 'outbox_agents_fresh_start',
    table: 'agents',
    event: 'update',
    of: ['fresh_start'],
    op: 'fresh_start',
    key: 'new.id',
    row: "json_object('id', new.id, 'cleared', old.fresh_start)",
    when: 'new.fresh_start is null and old.fresh_start is not null',
  },
  {
    name: 'outbox_agent_marks_insert',
    table: 'agent_marks',
    event: 'insert',
    op: 'insert',
    key: 'new.id',
  },
  {
    name: 'outbox_agent_marks_update',
    table: 'agent_marks',
    event: 'update',
    op: 'update',
    key: 'new.id',
  },
  {
    name: 'outbox_agent_sessions_insert',
    table: 'agent_sessions',
    event: 'insert',
    op: 'insert',
    key: "new.agent_id || ':' || new.ordinal",
  },
  {
    name: 'outbox_agent_sessions_update',
    table: 'agent_sessions',
    event: 'update',
    op: 'update',
    key: "new.agent_id || ':' || new.ordinal",
  },
  {
    name: 'outbox_agent_entries_delete',
    table: 'agent_entries',
    event: 'delete',
    op: 'delete',
    key: 'old.id',
    oldColumns: ['id', 'agent_id'],
  },
];

/** A random version 4 UUID, in SQL. */
const SQL_UUID =
  "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))";

const quoteName = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const quoteText = (text: string): string => `'${text.replaceAll("'", "''")}'`;

const sqliteOnly = (database: AppDatabase): void => {
  if (database.dialect !== 'sqlite') {
    throw new Error('Outbox capture needs SQLite: a PostgreSQL database belongs to the hub');
  }
};

/** Whether capture is on. False on a database that has no `settings` table yet. */
export const outboxCaptureOn = async <DB>(db: Kysely<DB>): Promise<boolean> => {
  const settings = await sql`
    select 1 from sqlite_master where type = 'table' and name = 'settings'
  `.execute(db);
  if (settings.rows.length === 0) return false;
  const { rows } = await sql<{ value: string }>`
    select value from settings where key = ${OUTBOX_CAPTURE_KEY}
  `.execute(db);
  return rows[0]?.value === 'true';
};

export const dropOutboxTriggers = async <DB>(db: Kysely<DB>): Promise<void> => {
  for (const t of CAPTURE_TRIGGERS) await sql.raw(`drop trigger if exists ${t.name}`).execute(db);
};

/**
 * Creates the triggers over the tables' current columns (`pragma_table_info` leaves generated
 * columns out), so a column added by a migration is
 * captured and one dropped is left out. Run again after every migration.
 */
export const createOutboxTriggers = async <DB>(db: Kysely<DB>): Promise<void> => {
  const { rows } = await sql<{ n: number }>`select count(*) as n from kysely_migration`.execute(db);
  const schema = rows[0]?.n ?? 0;
  const columnsOf = new Map<string, string[]>();
  for (const table of new Set(CAPTURE_TRIGGERS.map((t) => t.table))) {
    const info = await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(
      db,
    );
    columnsOf.set(
      table,
      info.rows.map((r) => r.name),
    );
  }
  for (const t of CAPTURE_TRIGGERS) {
    const columns = columnsOf.get(t.table) ?? [];
    const of = t.of?.filter((c) => columns.includes(c));
    if (of?.length === 0) continue;
    const kept = t.oldColumns ? t.oldColumns.filter((c) => columns.includes(c)) : columns;
    const ref = t.event === 'delete' ? 'old' : 'new';
    const row =
      t.row ??
      `json_object(${kept.map((c) => `${quoteText(c)}, ${ref}.${quoteName(c)}`).join(', ')})`;
    const event = of ? `update of ${of.map(quoteName).join(', ')}` : t.event;
    await sql
      .raw(
        `create trigger ${t.name} after ${event} on ${t.table}` +
          `${t.when === undefined ? '' : ` when ${t.when}`} begin ` +
          'insert into outbox (id, tbl, op, key, row, schema, at) values (' +
          `${SQL_UUID}, ${quoteText(t.table)}, ${quoteText(t.op)}, ${t.key}, ${row}, ` +
          `${String(schema)}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); end`,
      )
      .execute(db);
  }
};

/**
 * Starts copying this machine's agent writes to the outbox and keeps doing so across restarts and
 * migrations (`runMigrations` drops the triggers and creates them again). Throws on PostgreSQL.
 */
export const enableOutboxCapture = async (database: AppDatabase): Promise<void> => {
  sqliteOnly(database);
  await sqliteWriteTransaction(database.db, async (trx) => {
    await trx
      .insertInto('settings')
      .values({ key: OUTBOX_CAPTURE_KEY, value: 'true' })
      .onConflict((oc) => oc.column('key').doUpdateSet({ value: 'true' }))
      .execute();
    await dropOutboxTriggers<Database>(trx);
    await createOutboxTriggers<Database>(trx);
  });
};

/** Stops capture; rows already in the outbox stay. Throws on PostgreSQL. */
export const disableOutboxCapture = async (database: AppDatabase): Promise<void> => {
  sqliteOnly(database);
  await sqliteWriteTransaction(database.db, async (trx) => {
    await trx.deleteFrom('settings').where('key', '=', OUTBOX_CAPTURE_KEY).execute();
    await dropOutboxTriggers<Database>(trx);
  });
};
