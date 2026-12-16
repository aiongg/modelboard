import type { AgentId, EntryId, Timestamp } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import { sql } from 'kysely';
import type {
  AgentMark,
  AgentMarkDraft,
  AgentMarkRepository,
  MarkKind,
} from '../../domain/ports.ts';
import type { AgentMarksTable, Database } from '../db/schema.ts';
import { consoleLogger } from './kysely-board-item-repository.ts';
import type { RepositoryLogger } from './kysely-board-item-repository.ts';

const toMark = (row: Selectable<AgentMarksTable>): AgentMark => ({
  id: row.id as EntryId,
  agentId: row.agent_id as AgentId,
  seq: row.seq,
  kind: row.kind as MarkKind,
  sessionOrdinal: row.session_ordinal,
  afterEntryId: row.after_entry_id as EntryId | null,
  claudeUuid: row.claude_uuid,
  blockIndex: row.block_index,
  data: JSON.parse(row.data) as Record<string, unknown>,
  createdAt: row.created_at as Timestamp,
});

/** Inserts that lost their seq to concurrent ones before giving up. */
const MAX_ATTEMPTS = 20;

export class KyselyAgentMarkRepository implements AgentMarkRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger: RepositoryLogger = consoleLogger,
  ) {}

  async insert(mark: AgentMarkDraft): Promise<AgentMark> {
    // A concurrent insert can take the same seq first; this one then stores nothing and tries
    // the next. Inside a PostgreSQL transaction the conflict fails the transaction instead,
    // which the transaction runner runs again.
    for (let attempt = 1; ; attempt++) {
      const row = await this.db
        .insertInto('agent_marks')
        .values((eb) => ({
          id: mark.id,
          agent_id: mark.agentId,
          seq: eb
            .selectFrom('agent_marks')
            .select(sql<number>`coalesce(max(seq), 0) + 1`.as('next'))
            .where('agent_id', '=', mark.agentId),
          kind: mark.kind,
          session_ordinal: mark.sessionOrdinal,
          after_entry_id: mark.afterEntryId,
          claude_uuid: mark.claudeUuid,
          block_index: mark.blockIndex,
          data: JSON.stringify(mark.data),
          created_at: mark.createdAt,
        }))
        .onConflict((oc) => oc.columns(['agent_id', 'seq']).doNothing())
        .returningAll()
        .executeTakeFirst();
      if (row) return toMark(row);
      if (attempt >= MAX_ATTEMPTS) throw new Error(`No free seq for a mark of ${mark.agentId}`);
    }
  }

  async putReplica(mark: AgentMark): Promise<void> {
    const displaced = await this.db
      .deleteFrom('agent_marks')
      .where('agent_id', '=', mark.agentId)
      .where('seq', '=', mark.seq)
      .where('id', '!=', mark.id)
      .returning('id')
      .execute();
    if (displaced.length > 0) {
      this.logger.warn(
        {
          agentId: mark.agentId,
          seq: mark.seq,
          kept: mark.id,
          deleted: displaced.map((r) => r.id),
        },
        'A replica mark took the seq of another mark, which was deleted',
      );
    }
    const columns = {
      agent_id: mark.agentId,
      seq: mark.seq,
      kind: mark.kind,
      session_ordinal: mark.sessionOrdinal,
      after_entry_id: mark.afterEntryId,
      claude_uuid: mark.claudeUuid,
      block_index: mark.blockIndex,
      data: JSON.stringify(mark.data),
      created_at: mark.createdAt,
    };
    await this.db
      .insertInto('agent_marks')
      .values({ id: mark.id, ...columns })
      .onConflict((oc) => oc.column('id').doUpdateSet(columns))
      .execute();
  }

  async update(
    id: EntryId,
    patch: Partial<Pick<AgentMark, 'sessionOrdinal' | 'afterEntryId' | 'data'>>,
  ): Promise<AgentMark | undefined> {
    const set: Partial<Pick<AgentMarksTable, 'session_ordinal' | 'after_entry_id' | 'data'>> = {};
    if (patch.sessionOrdinal !== undefined) set.session_ordinal = patch.sessionOrdinal;
    if (patch.afterEntryId !== undefined) set.after_entry_id = patch.afterEntryId;
    if (patch.data !== undefined) set.data = JSON.stringify(patch.data);
    if (Object.keys(set).length === 0) return this.findById(id);
    const row = await this.db
      .updateTable('agent_marks')
      .set(set)
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst();
    return row && toMark(row);
  }

  async findById(id: EntryId): Promise<AgentMark | undefined> {
    const row = await this.db
      .selectFrom('agent_marks')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row && toMark(row);
  }

  async listByAgent(agentId: AgentId): Promise<AgentMark[]> {
    const rows = await this.db
      .selectFrom('agent_marks')
      .selectAll()
      .where('agent_id', '=', agentId)
      .orderBy('seq')
      .execute();
    return rows.map(toMark);
  }

  async listByAgents(agentIds: readonly AgentId[]): Promise<Map<AgentId, AgentMark[]>> {
    const result = new Map<AgentId, AgentMark[]>(agentIds.map((id) => [id, []]));
    if (agentIds.length === 0) return result;
    const rows = await this.db
      .selectFrom('agent_marks')
      .selectAll()
      .where('agent_id', 'in', agentIds)
      .orderBy('agent_id')
      .orderBy('seq')
      .execute();
    for (const row of rows) result.get(row.agent_id as AgentId)?.push(toMark(row));
    return result;
  }

  async setClaudeRef(id: EntryId, claudeUuid: string, blockIndex: number): Promise<void> {
    await this.db
      .updateTable('agent_marks')
      .set({ claude_uuid: claudeUuid, block_index: blockIndex })
      .where('id', '=', id)
      .execute();
  }
}
