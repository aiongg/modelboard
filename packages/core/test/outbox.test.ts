import { DEFAULT_AGENT_TITLE, newAgentId, newBoardId, newProjectId } from '@modelboard/shared';
import type { AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { buildAgent } from '../src/domain/agent.ts';
import {
  createRepositories,
  disableOutboxCapture,
  enableOutboxCapture,
  runMigrations,
} from '../src/index.ts';
import type { OutboxOp, Repositories } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';

const open: TestDatabase[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

const time = (n: number): Timestamp =>
  new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() as Timestamp;

const TABLE_KEYS: Record<string, string> = {
  agents: 'id',
  agent_marks: 'id',
  agent_sessions: "agent_id || ':' || ordinal",
};

/** A captured machine database with one agent and two legacy entries. */
const setup = async () => {
  const database = await openTestDatabase('sqlite');
  open.push(database);
  const repos = createRepositories(database.db);
  const projectId = newProjectId();
  await repos.projects.insert({
    id: projectId,
    path: '/w',
    key: 'OB',
    numberingProjectId: null,
    taskKey: 'OB',
    color: 'blue',
    remotes: [],
    machineId: null,
    open: true,
    tabIndex: 0,
    deletedAt: null,
    createdAt: time(0),
    lastOpenedAt: time(0),
  });
  await repos.boards.insert({
    id: newBoardId(),
    projectId,
    createdAt: time(0),
    updatedAt: time(0),
  });
  const agent = buildAgent(
    {
      id: newAgentId(),
      projectId,
      title: DEFAULT_AGENT_TITLE,
      model: 'sonnet',
      effort: 'medium',
      account: null,
      parentAgentId: null,
    },
    time(0),
  );
  await repos.agents.insert(agent);
  for (const [seq, id] of ['e1', 'e2'].entries()) {
    await sql`insert into agent_entries (id, agent_id, seq, kind, data, created_at)
      values (${id}, ${agent.id}, ${seq}, 'notice', '{}', ${time(0)})`.execute(database.db);
  }
  await enableOutboxCapture(database);
  return { database, repos, agentId: agent.id };
};

const ops = (repos: Repositories): Promise<OutboxOp[]> => repos.outbox.after(0, 1000);

const tableRow = async (database: TestDatabase, op: OutboxOp): Promise<unknown> => {
  const { rows } = await sql`
    select * from ${sql.table(op.tbl)} where ${sql.raw(TABLE_KEYS[op.tbl] ?? 'id')} = ${op.key}
  `.execute(database.db);
  // Generated columns, such as `workspace_id` kept for old workers, are not copied.
  const row = { ...(rows[0] as Record<string, unknown>) };
  delete row['workspace_id'];
  return row;
};

const runtimeUpdate = (database: TestDatabase, agentId: AgentId, status: string) =>
  sql`update agents set status = ${status}, updated_at = ${time(9)} where id = ${agentId}`.execute(
    database.db,
  );

describe('outbox capture', () => {
  it('captures agent writes in write order, with the rows as stored', async () => {
    const { database, repos, agentId } = await setup();
    const m1 = 'm1' as EntryId;
    await repos.marks.insert({
      id: m1,
      agentId,
      kind: 'user_message',
      sessionOrdinal: 1,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: { text: 'hi', source: 'user' },
      createdAt: time(1),
    });
    await repos.marks.update(m1, { data: { text: 'hi there', source: 'user' } });
    await repos.marks.setClaudeRef(m1, 'line-1', 0);
    const agent = await repos.agents.findById(agentId);
    if (!agent) throw new Error('no agent');
    await repos.agents.updateRuntime(agentId, { ...agent, status: 'running' }, time(2));
    await repos.agents.setTitleIfDefault(agentId, 'Parser', time(3));
    const session = await repos.sessions.upsert(agentId, 'claude-1', time(4));
    await repos.sessions.setConfigDir(agentId, session.ordinal, '/c');
    await repos.legacyEntries.deleteByIds(['e1' as EntryId]);

    const captured = await ops(repos);
    expect(captured.map((o) => `${o.tbl} ${o.op}`)).toEqual([
      'agent_marks insert',
      'agent_marks update',
      'agent_marks update',
      'agents runtime',
      'agents title',
      'agent_sessions insert',
      'agent_sessions update',
      'agent_entries delete',
    ]);
    const seqs = captured.map((o) => o.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(captured.at(-1)?.row).toEqual({ id: 'e1', agent_id: agentId });
    // The last op of each row holds the row as the table has it.
    const last = new Map(captured.filter((o) => o.op !== 'delete').map((o) => [o.key, o]));
    for (const op of last.values()) expect(op.row).toEqual(await tableRow(database, op));

    await repos.outbox.ack(captured[3]?.seq ?? 0);
    expect((await ops(repos)).map((o) => o.seq)).toEqual(seqs.slice(4));
    expect(await repos.outbox.after(seqs[5] ?? 0, 1)).toEqual([captured[6]]);
  });

  it('captures runtime writes of any writer, and not config writes', async () => {
    const { database, repos, agentId } = await setup();
    // An old worker's own SQL.
    await runtimeUpdate(database, agentId, 'running');
    // The hub's config, as the runner writes it.
    await sql`update agents set model = 'opus', effort = 'high', role = 'lead',
      updated_at = ${time(5)} where id = ${agentId}`.execute(database.db);
    await repos.agents.setClosed(agentId, time(7), time(7));

    const captured = await ops(repos);
    expect(captured.map((o) => o.op)).toEqual(['runtime']);
    expect(captured[0]?.row).toMatchObject({ id: agentId, status: 'running', model: 'sonnet' });

    await disableOutboxCapture(database);
    await runtimeUpdate(database, agentId, 'idle');
    expect(await ops(repos)).toHaveLength(1);
  });

  it('lets a migration drop a captured column, and captures writes after it', async () => {
    const { database, repos, agentId } = await setup();
    const drop = sql`alter table agents drop column handoff_manual_turn_started_at`;
    await expect(drop.execute(database.db)).rejects.toThrow();

    await runMigrations(database, undefined, {
      '9999_drop_captured': {
        up: async (db) => {
          await drop.execute(db);
        },
      },
    });
    await runtimeUpdate(database, agentId, 'running');

    const [op, ...rest] = await ops(repos);
    expect(rest).toEqual([]);
    expect(op?.row).toMatchObject({ id: agentId, status: 'running' });
    expect(op?.row).not.toHaveProperty('handoff_manual_turn_started_at');
    const { rows } = await sql<{ n: number }>`select count(*) as n from kysely_migration`.execute(
      database.db,
    );
    expect(op?.schema).toBe(rows[0]?.n);
  });

  it('refuses PostgreSQL', async () => {
    const { database } = await setup();
    await expect(enableOutboxCapture({ ...database, dialect: 'postgres' })).rejects.toThrow(
      /SQLite/,
    );
  });
});
