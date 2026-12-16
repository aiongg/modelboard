import { DEFAULT_AGENT_TITLE, newAgentId, newBoardId, newProjectId } from '@modelboard/shared';
import type { AgentId, EntryId, MachineId, ProjectEvent, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { buildAgent } from '../src/domain/agent.ts';
import { makeMachineOutboxUseCases } from '../src/application/machine-outbox.ts';
import {
  createRepositories,
  enableOutboxCapture,
  KyselyTransactionRunner,
  systemClock,
} from '../src/index.ts';
import type { CoreDeps, OutboxOp } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';

const open: TestDatabase[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

const time = (n: number): Timestamp =>
  new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() as Timestamp;
const MACHINE = 'm1' as MachineId;

/** One database holding one agent in a project on `machineId` (null: the hub). */
const seed = async (machineId: MachineId | null, capture: boolean, agentId = newAgentId()) => {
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
    machineId,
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
  await repos.agents.insert(
    buildAgent(
      {
        id: agentId,
        projectId,
        title: DEFAULT_AGENT_TITLE,
        model: 'sonnet',
        effort: 'medium',
        account: null,
        parentAgentId: null,
      },
      time(0),
    ),
  );
  if (capture) await enableOutboxCapture(database);
  return { database, repos, projectId, agentId };
};

const hubUseCases = (database: TestDatabase, repos: ReturnType<typeof createRepositories>) => {
  const events: ProjectEvent[] = [];
  const useCases = makeMachineOutboxUseCases({
    repos,
    tx: new KyselyTransactionRunner(database),
    clock: systemClock,
    events: { publish: (_p: unknown, e: ProjectEvent) => events.push(e) },
  } as unknown as CoreDeps);
  return { useCases, events };
};

const status = (database: TestDatabase, agentId: AgentId, value: string, tokens: number) =>
  sql`update agents set status = ${value}, input_tokens = ${tokens}, updated_at = ${time(tokens)}
    where id = ${agentId}`.execute(database.db);

describe('applying a machine outbox', () => {
  it('copies runtime, marks and sessions, ignores a replay, and publishes one upsert per agent', async () => {
    const machine = await seed(MACHINE, true);
    const hub = await seed(null, false, machine.agentId);
    // The hub's project is on the machine.
    await sql`update projects set machine_id = ${MACHINE}`.execute(hub.database.db);
    const { useCases, events } = hubUseCases(hub.database, hub.repos);

    await status(machine.database, machine.agentId, 'running', 1);
    await machine.repos.marks.insert({
      id: 'e1' as EntryId,
      agentId: machine.agentId,
      kind: 'notice',
      sessionOrdinal: null,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: { text: 'hello' },
      createdAt: time(1),
    });
    await machine.repos.sessions.upsert(machine.agentId, 'sess-1', time(2), '/cfg');
    await status(machine.database, machine.agentId, 'idle', 2);
    const ops = await machine.repos.outbox.after(0, 100);

    const first = await useCases.apply(MACHINE, ops);
    expect(first).toMatchObject({ appliedSeq: ops.at(-1)?.seq, applied: ops.length, refused: 0 });
    expect(await hub.repos.agents.findById(machine.agentId)).toMatchObject({
      status: 'idle',
      usage: { inputTokens: 2 },
    });
    expect((await hub.repos.marks.listByAgent(machine.agentId)).map((m) => m.id)).toEqual(['e1']);
    expect(await hub.repos.sessions.listByAgent(machine.agentId)).toHaveLength(1);
    expect(events.filter((e) => e.type === 'agent.upserted')).toHaveLength(1);

    // A replay of the same ops changes nothing and publishes nothing.
    const again = await useCases.apply(MACHINE, ops);
    expect(again).toMatchObject({ applied: 0, appliedSeq: first.appliedSeq });
    expect(events).toHaveLength(1);
    expect(await hub.repos.machineOutbox.appliedSeq(MACHINE)).toBe(first.appliedSeq);
  });

  it('clears the hub’s fresh start once the machine’s new conversation answered it, unless the chat moved again', async () => {
    const machine = await seed(MACHINE, true);
    const hub = await seed(null, false, machine.agentId);
    await sql`update projects set machine_id = ${MACHINE}`.execute(hub.database.db);
    const { useCases, events } = hubUseCases(hub.database, hub.repos);
    const fresh = { from: 'a', handOff: false };
    const { agentId } = machine;
    await hub.repos.agents.setFreshStart(agentId, fresh, time(1));
    // The config push sets it on the machine; the worker clears it at its new conversation.
    await machine.repos.agents.setFreshStart(agentId, fresh, time(1));
    await machine.repos.agents.setFreshStart(agentId, null, time(2));
    const ops = await machine.repos.outbox.after(0, 100);
    expect(ops.map((o) => `${o.tbl} ${o.op}`)).toEqual(['agents fresh_start']);

    // Published although the agent's stream is live: the stream's upsert has the hub's config.
    await useCases.apply(MACHINE, ops, { hasLiveStream: () => true });
    expect(await hub.repos.agents.findById(agentId)).toMatchObject({ freshStart: null });
    expect(events).toMatchObject([{ type: 'agent.upserted', agent: { freshStart: null } }]);

    // The chat moved again before the clear arrived: the newer fresh start stays.
    const later = { from: 'c', handOff: false };
    await hub.repos.agents.setFreshStart(agentId, later, time(3));
    await machine.repos.agents.setFreshStart(agentId, fresh, time(3));
    await machine.repos.agents.setFreshStart(agentId, null, time(4));
    const seen = await machine.repos.outbox.after(ops[0]?.seq ?? 0, 100);
    await useCases.apply(MACHINE, seen);
    expect(await hub.repos.agents.findById(agentId)).toMatchObject({ freshStart: later });

    // A switch's handoff the hub dropped (`handOff` only) is still the move the machine answered.
    const handOff = { from: 'c', handOff: true };
    await hub.repos.agents.setFreshStart(agentId, { ...handOff, handOff: false }, time(5));
    await machine.repos.agents.setFreshStart(agentId, handOff, time(5));
    await machine.repos.agents.setFreshStart(agentId, null, time(6));
    await useCases.apply(MACHINE, await machine.repos.outbox.after(seen.at(-1)?.seq ?? 0, 100));
    expect(await hub.repos.agents.findById(agentId)).toMatchObject({ freshStart: null });
  });

  it('refuses ops for an agent of another machine and moves past them', async () => {
    const machine = await seed(MACHINE, true);
    // On the hub the same agent belongs to a hub project.
    const hub = await seed(null, false, machine.agentId);
    const { useCases, events } = hubUseCases(hub.database, hub.repos);
    await status(machine.database, machine.agentId, 'running', 5);
    const ops = await machine.repos.outbox.after(0, 100);

    const result = await useCases.apply(MACHINE, ops);
    expect(result).toMatchObject({ applied: 0, refused: 1, appliedSeq: ops[0]?.seq });
    expect(await hub.repos.agents.findById(machine.agentId)).toMatchObject({ status: 'idle' });
    expect(events).toHaveLength(0);
  });

  it('stops at an op it does not know, keeping order', async () => {
    const machine = await seed(MACHINE, true);
    const hub = await seed(null, false, machine.agentId);
    await sql`update projects set machine_id = ${MACHINE}`.execute(hub.database.db);
    const { useCases } = hubUseCases(hub.database, hub.repos);
    await status(machine.database, machine.agentId, 'running', 1);
    await status(machine.database, machine.agentId, 'idle', 2);
    const [a, b] = await machine.repos.outbox.after(0, 100);
    if (!a || !b) throw new Error('Expected two ops');
    const unknown: OutboxOp = { ...a, seq: a.seq + 0.5, tbl: 'future_table' };

    const result = await useCases.apply(MACHINE, [a, unknown, b]);
    expect(result).toMatchObject({ applied: 1, stoppedAt: unknown.seq, appliedSeq: a.seq });
    expect(await hub.repos.agents.findById(machine.agentId)).toMatchObject({
      status: 'running',
    });
  });
});
