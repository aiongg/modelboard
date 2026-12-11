import { AgentEntry } from '@modelboard/shared';
import type { AgentEntryDraft, AgentEntryKind, AgentId, EntryId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import { sql } from 'kysely';
import type { AgentEntryRepository } from '../../domain/ports.ts';
import type { AgentEntriesTable, Database } from '../db/schema.ts';

const toEntity = (row: Selectable<AgentEntriesTable>): AgentEntry =>
  AgentEntry.parse({
    ...(JSON.parse(row.data) as object),
    id: row.id,
    agentId: row.agent_id,
    seq: row.seq,
    kind: row.kind,
    createdAt: row.created_at,
  });

export class KyselyAgentEntryRepository implements AgentEntryRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async listAfter(
    agentId: AgentId,
    afterSeq: number,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    let query = this.db
      .selectFrom('agent_entries')
      .selectAll()
      .where('agent_id', '=', agentId)
      .where('seq', '>', afterSeq)
      .orderBy('seq')
      .limit(limit);
    if (kinds !== undefined) query = query.where('kind', 'in', [...kinds]);
    const rows = await query.execute();
    return rows.map(toEntity);
  }

  async listRecent(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    let query = this.db
      .selectFrom('agent_entries')
      .selectAll()
      .where('agent_id', '=', agentId)
      .orderBy('seq', 'desc')
      .limit(limit);
    if (kinds !== undefined) query = query.where('kind', 'in', [...kinds]);
    const rows = await query.execute();
    return rows.reverse().map(toEntity);
  }

  async findById(id: EntryId): Promise<AgentEntry | undefined> {
    const row = await this.db
      .selectFrom('agent_entries')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toEntity(row);
  }

  async listPendingPermissions(agentId: AgentId): Promise<AgentEntry[]> {
    const rows = await this.db
      .selectFrom('agent_entries')
      .selectAll()
      .where('agent_id', '=', agentId)
      .where('kind', '=', 'permission_request')
      .where(sql<string>`json_extract(data, '$.decision')`, '=', 'pending')
      .orderBy('seq')
      .execute();
    return rows.map(toEntity);
  }

  async upsert(entry: AgentEntryDraft): Promise<AgentEntry> {
    const { id, agentId, kind, createdAt, ...fields } = entry;
    const row = await this.db
      .insertInto('agent_entries')
      .values((eb) => ({
        id,
        agent_id: agentId,
        seq: eb
          .selectFrom('agent_entries')
          .select(sql<number>`coalesce(max(seq), 0) + 1`.as('next'))
          .where('agent_id', '=', agentId),
        kind,
        data: JSON.stringify(fields),
        created_at: createdAt,
      }))
      .onConflict((oc) =>
        oc.column('id').doUpdateSet((eb) => ({
          kind: eb.ref('excluded.kind'),
          data: eb.ref('excluded.data'),
        })),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    return toEntity(row);
  }
}
