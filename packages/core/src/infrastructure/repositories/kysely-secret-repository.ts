import type { ProjectId, SecretKind, SecretMeta, Timestamp } from '@modelboard/shared';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import type { SecretRepository, StoredSecret } from '../../domain/ports.ts';
import type { Database } from '../db/schema.ts';

type Row = Database['secrets'];

const toMeta = (r: Omit<Row, 'value'>): SecretMeta => ({
  id: r.id,
  projectId: r.project_id as ProjectId | null,
  name: r.name,
  kind: r.kind as SecretKind,
  keyId: r.key_id,
  createdAt: r.created_at as Timestamp,
  updatedAt: r.updated_at as Timestamp,
});

const toStored = (r: Row): StoredSecret => ({ ...toMeta(r), value: r.value });

export class KyselySecretRepository implements SecretRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async list(): Promise<SecretMeta[]> {
    const rows = await this.db
      .selectFrom('secrets')
      .select(['id', 'project_id', 'name', 'kind', 'key_id', 'created_at', 'updated_at'])
      .orderBy('name')
      .orderBy('id')
      .execute();
    return rows.map(toMeta);
  }

  async findById(id: string): Promise<StoredSecret | undefined> {
    const row = await this.db
      .selectFrom('secrets')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toStored(row);
  }

  async findByScopeName(
    projectId: ProjectId | null,
    name: string,
  ): Promise<StoredSecret | undefined> {
    const row = await this.db
      .selectFrom('secrets')
      .selectAll()
      .where('name', '=', name)
      .where(sql<boolean>`coalesce(project_id, '') = ${projectId ?? ''}`)
      .executeTakeFirst();
    return row && toStored(row);
  }

  async upsert(s: StoredSecret): Promise<void> {
    await this.db
      .insertInto('secrets')
      .values({
        id: s.id,
        project_id: s.projectId,
        name: s.name,
        kind: s.kind,
        value: s.value,
        key_id: s.keyId,
        created_at: s.createdAt,
        updated_at: s.updatedAt,
      })
      .onConflict((oc) =>
        oc.column('id').doUpdateSet({
          project_id: s.projectId,
          name: s.name,
          kind: s.kind,
          value: s.value,
          key_id: s.keyId,
          updated_at: s.updatedAt,
        }),
      )
      .execute();
  }

  async remove(id: string): Promise<void> {
    await this.db.deleteFrom('secrets').where('id', '=', id).execute();
  }
}
