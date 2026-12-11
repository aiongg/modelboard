import { AgentEntry } from '@modelboard/shared';
import type { AgentId, EntryId } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import type { LegacyEntryRepository } from '../../domain/ports.ts';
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

const DELETE_CHUNK = 500;

export class KyselyLegacyEntryRepository implements LegacyEntryRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async listByAgent(agentId: AgentId): Promise<AgentEntry[]> {
    const rows = await this.db
      .selectFrom('agent_entries')
      .selectAll()
      .where('agent_id', '=', agentId)
      .orderBy('seq')
      .execute();
    return rows.map(toEntity);
  }

  async deleteByIds(ids: readonly EntryId[]): Promise<void> {
    for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
      await this.db
        .deleteFrom('agent_entries')
        .where('id', 'in', ids.slice(i, i + DELETE_CHUNK))
        .execute();
    }
  }

  async agentIdsWithEntries(): Promise<AgentId[]> {
    const rows = await this.db.selectFrom('agent_entries').select('agent_id').distinct().execute();
    return rows.map((r) => r.agent_id as AgentId);
  }
}
