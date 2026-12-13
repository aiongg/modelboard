import type { Kysely } from 'kysely';
import { renameToProjects, renameToWorkspaces } from '../migrations/0011_projects.ts';

/** SQLite's 0011, with PostgreSQL's constraint names and stored generated columns. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await renameToProjects(db, 'postgres');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await renameToWorkspaces(db, 'postgres');
}
