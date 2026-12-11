import type { Kysely } from 'kysely';
import type { Database } from './schema.ts';
import { Migrator } from 'kysely/migration';
import { migrations } from './migrations/index.ts';

export const runMigrations = async (db: Kysely<Database>): Promise<void> => {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(migrations) },
  });
  const { error } = await migrator.migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error('Migration failed', { cause: error });
};
