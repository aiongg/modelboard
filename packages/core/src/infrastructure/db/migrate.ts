import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import { Migrator } from 'kysely/migration';
import type { DatabaseDialect } from './database.ts';
import { migrations } from './migrations/index.ts';
import { postgresMigrations } from './migrations-postgres/index.ts';

const currentSchema = async <DB>(db: Kysely<DB>): Promise<string | undefined> => {
  const { rows } = await sql<{ schema: string | null }>`select current_schema() as schema`.execute(
    db,
  );
  return rows[0]?.schema ?? undefined;
};

/** Migrates to the latest schema, or to `target` (a migration name) when given. */
export const runMigrations = async <DB>(
  { db, dialect }: { db: Kysely<DB>; dialect: DatabaseDialect },
  target?: string,
): Promise<void> => {
  const set = dialect === 'postgres' ? postgresMigrations : migrations;
  const schema = dialect === 'postgres' ? await currentSchema(db) : undefined;
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(set) },
    // Kysely looks for its own tables in every schema it can see unless given one; another
    // schema's would pass for ours.
    ...(schema !== undefined && { migrationTableSchema: schema }),
  });
  const { error } =
    target === undefined ? await migrator.migrateToLatest() : await migrator.migrateTo(target);
  if (error) throw error instanceof Error ? error : new Error('Migration failed', { cause: error });
};
