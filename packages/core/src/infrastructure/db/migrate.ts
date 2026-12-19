import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';
import { Migrator } from 'kysely/migration';
import {
  copySqliteDatabase,
  createDatabase,
  createOutboxTriggers,
  dropOutboxTriggers,
  isSqliteBusy,
  outboxCaptureOn,
} from './database.ts';
import type { DatabaseDialect } from './database.ts';
import { migrations } from './migrations/index.ts';
import { postgresMigrations } from './migrations-postgres/index.ts';

const currentSchema = async <DB>(db: Kysely<DB>): Promise<string | undefined> => {
  const { rows } = await sql<{ schema: string | null }>`select current_schema() as schema`.execute(
    db,
  );
  return rows[0]?.schema ?? undefined;
};

/**
 * Migrations that rebuild a table other tables point to. They run with foreign keys off, which
 * SQLite cannot change inside the transaction, so the lock below is taken after turning them off.
 */
export const MIGRATIONS_WITHOUT_FOREIGN_KEYS: ReadonlySet<string> = new Set(['0024_project_paths']);

/** How long a process waits for another one's migrations before it gives up. */
const SQLITE_LOCK_WAIT_MS = 10 * 60_000;
const SQLITE_LOCK_RETRY_MS = 100;

/**
 * Runs `work` in one `begin immediate` transaction. Kysely takes no migration lock and opens no
 * transaction on SQLite, so the API and the agent host, started together, would both run what is
 * pending. Holding the write lock for the whole run makes the second process wait, then find
 * nothing left to do; a run that fails leaves none of its changes. SQLite drops the lock of a
 * process that dies. The lock is retried here rather than through the connection's busy timeout,
 * which blocks the whole process while it waits.
 */
const inSqliteWriteLock = async <DB>(db: Kysely<DB>, work: () => Promise<void>): Promise<void> => {
  const { rows } = await sql<{ timeout: number }>`pragma busy_timeout`.execute(db);
  const busyTimeout = rows[0]?.timeout ?? 0;
  const deadline = Date.now() + SQLITE_LOCK_WAIT_MS;
  await sql`pragma busy_timeout = 0`.execute(db);
  try {
    for (;;) {
      try {
        await sql`begin immediate`.execute(db);
        break;
      } catch (err) {
        if (!isSqliteBusy(err) || Date.now() > deadline) throw err;
        await new Promise((resolve) => setTimeout(resolve, SQLITE_LOCK_RETRY_MS));
      }
    }
  } finally {
    await sql.raw(`pragma busy_timeout = ${String(busyTimeout)}`).execute(db);
  }
  try {
    await work();
    await sql`commit`.execute(db);
  } catch (err) {
    await sql`rollback`.execute(db).catch(() => undefined);
    throw err;
  }
};

/**
 * Migrates to the latest schema, or to `target` (a migration name) when given. Tests pass
 * `extra` to run migrations of their own after the release's.
 */
export const runMigrations = async <DB>(
  { db, dialect }: { db: Kysely<DB>; dialect: DatabaseDialect },
  target?: string,
  extra: Record<string, Migration> = {},
): Promise<void> => {
  const set = { ...(dialect === 'postgres' ? postgresMigrations : migrations), ...extra };
  const schema = dialect === 'postgres' ? await currentSchema(db) : undefined;
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(set) },
    // Kysely looks for its own tables in every schema it can see unless given one; another
    // schema's would pass for ours.
    ...(schema !== undefined && { migrationTableSchema: schema }),
  });
  const migrate = async (): Promise<void> => {
    const { error } =
      target === undefined ? await migrator.migrateToLatest() : await migrator.migrateTo(target);
    if (error) {
      throw error instanceof Error ? error : new Error('Migration failed', { cause: error });
    }
  };
  if (dialect === 'postgres') {
    await migrate();
    return;
  }
  // The capture triggers name columns, so a migration could not drop or rename one under them.
  // They are created again over the migrated tables, and on every start, inside the same lock, so
  // no write falls between.
  const run = (): Promise<void> =>
    inSqliteWriteLock(db, async () => {
      const capture = await outboxCaptureOn(db);
      if (capture) await dropOutboxTriggers(db);
      await migrate();
      if (capture) await createOutboxTriggers(db);
    });
  const done = await sql<{ name: string }>`select name from kysely_migration`
    .execute(db)
    .then((r) => new Set(r.rows.map((row) => row.name)))
    .catch(() => new Set<string>());
  // Going up runs what is not done and up to the target; going down undoes what is done above it.
  const rebuilding = Object.keys(set).some(
    (name) =>
      MIGRATIONS_WITHOUT_FOREIGN_KEYS.has(name) &&
      (done.has(name)
        ? target !== undefined && name > target
        : target === undefined || name <= target),
  );
  if (!rebuilding) {
    await run();
    return;
  }
  await sql`pragma foreign_keys = off`.execute(db);
  try {
    await run();
  } finally {
    await sql`pragma foreign_keys = on`.execute(db);
  }
};

/**
 * Runs the migrations on a copy of the SQLite database at `path`, made beside it, then deletes
 * the copy; rejects with what they throw. A deploy runs this with the new release before it
 * restarts anything, so a release whose migrations fail on this database never replaces the
 * running one. `extra` as for `runMigrations`.
 */
export const checkMigrations = async (
  path: string,
  extra: Record<string, Migration> = {},
): Promise<void> => {
  const copy = join(dirname(path), `.${basename(path)}.migration-check-${randomUUID()}`);
  try {
    copySqliteDatabase(path, copy);
    const database = createDatabase({ dialect: 'sqlite', path: copy });
    try {
      await runMigrations(database, undefined, extra);
    } finally {
      await database.db.destroy();
    }
  } finally {
    await Promise.all(
      ['', '-wal', '-shm', '-journal'].map((suffix) => rm(`${copy}${suffix}`, { force: true })),
    );
  }
};
