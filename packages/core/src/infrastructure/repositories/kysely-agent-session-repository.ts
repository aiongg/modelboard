import type { AgentId, Timestamp } from '@modelboard/shared';
import type { Kysely, Selectable } from 'kysely';
import { sql } from 'kysely';
import type { AgentSession, AgentSessionRepository } from '../../domain/ports.ts';
import type { AgentSessionsTable, Database } from '../db/schema.ts';
import { consoleLogger } from './kysely-board-item-repository.ts';
import type { RepositoryLogger } from './kysely-board-item-repository.ts';

const toSession = (row: Selectable<AgentSessionsTable>): AgentSession => ({
  agentId: row.agent_id as AgentId,
  ordinal: row.ordinal,
  claudeSessionId: row.claude_session_id,
  configDir: row.config_dir,
  createdAt: row.created_at as Timestamp,
});

/** Upserts that lost their ordinal to concurrent ones before giving up. */
const MAX_ATTEMPTS = 20;

export class KyselyAgentSessionRepository implements AgentSessionRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger: RepositoryLogger = consoleLogger,
  ) {}

  async upsert(
    agentId: AgentId,
    claudeSessionId: string,
    createdAt: Timestamp,
    configDir: string | null = null,
  ): Promise<AgentSession> {
    // A concurrent upsert can take the same ordinal first; this one then stores nothing and
    // tries the next. Inside a PostgreSQL transaction the conflict fails the transaction instead,
    // which the transaction runner runs again.
    for (let attempt = 1; ; attempt++) {
      await this.db
        .insertInto('agent_sessions')
        .values((eb) => ({
          agent_id: agentId,
          ordinal: eb
            .selectFrom('agent_sessions')
            .select(sql<number>`coalesce(max(ordinal), 0) + 1`.as('next'))
            .where('agent_id', '=', agentId),
          claude_session_id: claudeSessionId,
          config_dir: configDir,
          created_at: createdAt,
        }))
        .onConflict((oc) => oc.doNothing())
        .execute();
      const row = await this.db
        .selectFrom('agent_sessions')
        .selectAll()
        .where('agent_id', '=', agentId)
        .where('claude_session_id', '=', claudeSessionId)
        .executeTakeFirst();
      if (row) return toSession(row);
      if (attempt >= MAX_ATTEMPTS) throw new Error(`No free ordinal for a session of ${agentId}`);
    }
  }

  async putReplica(session: AgentSession): Promise<void> {
    const displaced = await this.db
      .deleteFrom('agent_sessions')
      .where('agent_id', '=', session.agentId)
      .where('claude_session_id', '=', session.claudeSessionId)
      .where('ordinal', '!=', session.ordinal)
      .returning('ordinal')
      .execute();
    if (displaced.length > 0) {
      this.logger.warn(
        {
          agentId: session.agentId,
          claudeSessionId: session.claudeSessionId,
          kept: session.ordinal,
          deleted: displaced.map((r) => r.ordinal),
        },
        'A replica session took the session id of another ordinal, which was deleted',
      );
    }
    const columns = {
      claude_session_id: session.claudeSessionId,
      config_dir: session.configDir,
      created_at: session.createdAt,
    };
    await this.db
      .insertInto('agent_sessions')
      .values({ agent_id: session.agentId, ordinal: session.ordinal, ...columns })
      .onConflict((oc) => oc.columns(['agent_id', 'ordinal']).doUpdateSet(columns))
      .execute();
  }

  async listByAgent(agentId: AgentId): Promise<AgentSession[]> {
    const rows = await this.db
      .selectFrom('agent_sessions')
      .selectAll()
      .where('agent_id', '=', agentId)
      .orderBy('ordinal')
      .execute();
    return rows.map(toSession);
  }

  async setConfigDir(agentId: AgentId, ordinal: number, configDir: string): Promise<void> {
    await this.db
      .updateTable('agent_sessions')
      .set({ config_dir: configDir })
      .where('agent_id', '=', agentId)
      .where('ordinal', '=', ordinal)
      .execute();
  }
}
