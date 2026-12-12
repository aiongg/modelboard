import type { Kysely } from 'kysely';
import { Migrator } from 'kysely/migration';
import type { DatabaseDialect } from './database.ts';
import { migrations } from './migrations/index.ts';
import { postgresMigrations } from './migrations-postgres/index.ts';

/** Migrates to the latest schema, or to `target` (a migration name) when given. */
export const runMigrations = async <DB>(
  { db, dialect }: { db: Kysely<DB>; dialect: DatabaseDialect },
  target?: string,
): Promise<void> => {
  const set = dialect === 'postgres' ? postgresMigrations : migrations;
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(set) },
  });
  const { error } =
    target === undefined ? await migrator.migrateToLatest() : await migrator.migrateTo(target);
  if (error) throw error instanceof Error ? error : new Error('Migration failed', { cause: error });
};
