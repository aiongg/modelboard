import { sql } from 'kysely';
import type { Kysely } from 'kysely';
import { createIndex, dropIndex } from '../migrations/0024_project_paths.ts';

/** PostgreSQL drops the constraint; no rebuild. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table projects drop constraint projects_path_key`.execute(db);
  await createIndex(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await dropIndex(db);
  await sql`alter table projects add constraint projects_path_key unique (path)`.execute(db);
}
