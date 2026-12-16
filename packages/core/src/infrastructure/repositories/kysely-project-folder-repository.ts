import type { FolderState } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import type { ProjectFolderRepository } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

export class KyselyProjectFolderRepository implements ProjectFolderRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async load(): Promise<FolderState> {
    const [folders, entries] = await Promise.all([
      this.db.selectFrom('project_folders').selectAll().execute(),
      this.db.selectFrom('project_folder_entries').selectAll().execute(),
    ]);
    return {
      folders: folders.map((f) => ({
        id: f.id as never,
        name: f.name,
        parentId: f.parent_id as never,
        position: f.position,
        deleted: f.deleted !== 0,
      })),
      entries: entries.map((e) => ({
        projectId: e.project_id as never,
        folderId: e.folder_id as never,
        position: e.position,
      })),
    };
  }

  /** The tree is small, so it replaces every row. */
  async save(next: FolderState): Promise<void> {
    const now = new Date().toISOString();
    const created = new Map(
      (await this.db.selectFrom('project_folders').select(['id', 'created_at']).execute()).map(
        (r) => [r.id, r.created_at],
      ),
    );
    await this.db.deleteFrom('project_folders').execute();
    await this.db.deleteFrom('project_folder_entries').execute();
    // Rows go in batches: both engines cap the parameters of one statement.
    for (let i = 0; i < next.folders.length; i += 500) {
      await this.db
        .insertInto('project_folders')
        .values(
          next.folders.slice(i, i + 500).map((f) => ({
            id: f.id,
            name: f.name,
            parent_id: f.parentId,
            position: f.position,
            deleted: f.deleted ? 1 : 0,
            created_at: created.get(f.id) ?? now,
            updated_at: now,
          })),
        )
        .execute();
    }
    for (let i = 0; i < next.entries.length; i += 500) {
      await this.db
        .insertInto('project_folder_entries')
        .values(
          next.entries.slice(i, i + 500).map((e) => ({
            project_id: e.projectId,
            folder_id: e.folderId,
            position: e.position,
            updated_at: now,
          })),
        )
        .execute();
    }
  }
}
