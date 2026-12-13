import type { AgentId, EntryId, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createRepositories, runMigrations } from '../src/index.ts';

const NOW = '2026-01-01T00:00:00.000Z' as Timestamp;
const A = '00000000-0000-4000-8000-00000000000a' as AgentId;
const B = '00000000-0000-4000-8000-00000000000b' as AgentId;

let db: ReturnType<typeof createDatabase>['db'];

beforeEach(() => {
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
});
afterEach(async () => {
  await db.destroy();
});

/** `legacy`: the schema before 0011, when projects were called workspaces. */
const seedAgent = async (id: string, session: string | null, legacy = false) => {
  const projects = sql.table(legacy ? 'workspaces' : 'projects');
  const projectId = sql.ref(legacy ? 'workspace_id' : 'project_id');
  await sql`insert into ${projects} (id, path, open, tab_index, created_at, last_opened_at)
    select ${'w-' + id}, ${'/p/' + id}, 0, null, ${NOW}, ${NOW}
    where not exists (select 1 from ${projects} where id = ${'w-' + id})`.execute(db);
  await sql`insert into agents (id, ${projectId}, title, model, effort, claude_session_id, status,
      input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, created_at, updated_at)
    values (${id}, ${'w-' + id}, 't', 'm', 'e', ${session}, 'idle', 0, 0, 0, 0, 0, ${NOW}, ${NOW})`.execute(
    db,
  );
};

const entry = async (agent: string, id: string, seq: number, kind: string, data: object = {}) => {
  await sql`insert into agent_entries (id, agent_id, seq, kind, data, created_at)
    values (${id}, ${agent}, ${seq}, ${kind}, ${JSON.stringify(data)}, ${NOW})`.execute(db);
};

describe('migration 0006', () => {
  it('moves metadata to marks with anchors and keeps content rows', async () => {
    await runMigrations({ db, dialect: 'sqlite' }, '0003_window_agent_id');
    await seedAgent(A, 'sess-a', true);
    await seedAgent(B, null, true);
    await entry(A, 'u1', 1, 'user_message', { text: 'hi', source: 'user' });
    await entry(A, 't1', 2, 'assistant_text', { text: 'x' });
    await entry(A, 'c1', 3, 'tool_call', { parentToolUseId: null });
    await entry(A, 'c2', 4, 'tool_call', { parentToolUseId: 'toolu_1' });
    await entry(A, 'p1', 5, 'permission_request', { decision: 'pending' });
    await entry(A, 'r1', 6, 'turn_result', {});
    await entry(B, 'n1', 1, 'notice', { text: 'n' });

    await runMigrations({ db, dialect: 'sqlite' });

    const marks = await db.selectFrom('agent_marks').selectAll().orderBy('id').execute();
    expect(
      marks.map((m) => [
        m.id,
        m.agent_id === A ? 'A' : 'B',
        m.seq,
        m.after_entry_id,
        m.session_ordinal,
      ]),
    ).toEqual([
      ['n1', 'B', 1, null, null],
      ['p1', 'A', 5, 'c1', 1],
      ['r1', 'A', 6, 'c1', 1],
      ['u1', 'A', 1, null, 1],
    ]);
    expect(JSON.parse(marks.find((m) => m.id === 'u1')?.data ?? 'null')).toEqual({
      text: 'hi',
      source: 'user',
    });
    const left = await db.selectFrom('agent_entries').select('id').orderBy('seq').execute();
    expect(left.map((r) => r.id)).toEqual(['t1', 'c1', 'c2']);
    const sessions = await db.selectFrom('agent_sessions').selectAll().execute();
    expect(sessions).toMatchObject([{ agent_id: A, ordinal: 1, claude_session_id: 'sess-a' }]);
  });
});

describe('transcript repositories', () => {
  const draft = (id: string, kind: 'user_message' | 'notice' = 'notice') => ({
    id: id as EntryId,
    agentId: A,
    kind,
    sessionOrdinal: null,
    afterEntryId: null,
    claudeUuid: null,
    blockIndex: null,
    data: { text: 'hello' },
    createdAt: NOW,
  });

  it('numbers marks per agent, and lists without N+1', async () => {
    await runMigrations({ db, dialect: 'sqlite' });
    await seedAgent(A, null);
    await seedAgent(B, null);
    const { marks } = createRepositories(db);
    expect((await marks.insert(draft('m1'))).seq).toBe(1);
    expect((await marks.insert(draft('m2', 'user_message'))).seq).toBe(2);
    expect((await marks.insert({ ...draft('m3'), agentId: B })).seq).toBe(1);

    await marks.setClaudeRef('m2' as EntryId, 'uuid-1', 3);
    expect(await marks.findById('m2' as EntryId)).toMatchObject({
      claudeUuid: 'uuid-1',
      blockIndex: 3,
      data: { text: 'hello' },
    });
    await marks.update('m1' as EntryId, { afterEntryId: 'e1' as EntryId });
    const byAgent = await marks.listByAgents([A, B]);
    expect(byAgent.get(A)?.map((m) => [m.id, m.afterEntryId])).toEqual([
      ['m1', 'e1'],
      ['m2', null],
    ]);
    expect(byAgent.get(B)?.map((m) => m.id)).toEqual(['m3']);
  });

  it('assigns session ordinals once per session id', async () => {
    await runMigrations({ db, dialect: 'sqlite' });
    await seedAgent(A, null);
    const { sessions } = createRepositories(db);
    expect((await sessions.upsert(A, 's1', NOW)).ordinal).toBe(1);
    expect((await sessions.upsert(A, 's2', NOW)).ordinal).toBe(2);
    expect((await sessions.upsert(A, 's1', NOW)).ordinal).toBe(1);
    await sessions.setConfigDir(A, 2, '/cfg');
    expect((await sessions.listByAgent(A)).map((s) => [s.ordinal, s.configDir])).toEqual([
      [1, null],
      [2, '/cfg'],
    ]);
  });

  it('lists, deletes and finds agents of legacy entries', async () => {
    await runMigrations({ db, dialect: 'sqlite' });
    await seedAgent(A, null);
    await entry(A, 'e1', 1, 'assistant_text', { text: 'x' });
    await entry(A, 'e2', 2, 'assistant_text', { text: 'y' });
    const { legacyEntries } = createRepositories(db);
    expect(await legacyEntries.agentIdsWithEntries()).toEqual([A]);
    expect((await legacyEntries.listByAgent(A)).map((e) => e.id)).toEqual(['e1', 'e2']);
    await legacyEntries.deleteByIds(['e1' as EntryId]);
    expect((await legacyEntries.listByAgent(A)).map((e) => e.id)).toEqual(['e2']);
  });
});
