import { request } from 'node:http';
import { join } from 'node:path';
import { newAgentId } from '@modelboard/shared';
import type { AgentId, EntryId } from '@modelboard/shared';
import { afterEach, expect, it } from 'vitest';
import { startTwoBoards, until } from './two-boards.ts';
import type { Board, TwoBoards } from './two-boards.ts';

let boards: TwoBoards | null = null;
afterEach(async () => {
  await boards?.close();
  boards = null;
});

/** A machine in runner mode, and a chat on the hub whose project is on that machine. */
const setup = async () => {
  const two = await startTwoBoards({ outboxRefreshMs: 50 });
  boards = two;
  const { hub, machine, machineId } = two;
  await machine.enterRunnerMode();
  await two.setMachineMode('runner');
  const chat = await two.newChat(hub);
  await hub.database.db
    .updateTable('projects')
    .set({ machine_id: machineId })
    .where('id', '=', chat.projectId)
    .execute();
  return { two, hub, machine, ...chat };
};

const idle = async (board: Board, agentId: AgentId) =>
  (await board.repos.agents.findById(agentId))?.status === 'idle';

it('runs a turn of a machine agent on the machine, with its marks and runtime in the hub database', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'hello', 'hi there', machine);

  const onMachine = await machine.repos.agents.findById(agentId);
  expect(onMachine?.usage.inputTokens).toBeGreaterThan(0);
  const marks = async (b: Board) =>
    (await b.repos.marks.listByAgent(agentId)).map((m) => [m.id, m.seq, m.kind]);
  await until('the hub marks to match the machine', async () => {
    const [h, m] = [await marks(hub), await marks(machine)];
    return h.length > 0 && JSON.stringify(h) === JSON.stringify(m);
  });
  // The hub started no worker of its own.
  expect(hub.workers().size).toBe(0);
  expect(machine.workers().size).toBe(1);
});

it('keeps a machine agent through a cut link, fails its tool calls at once, and adopts the worker again', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'first', 'one', machine);

  // A turn starts, then the link is cut.
  const before = Date.now();
  await hub.call(
    'POST',
    `/api/agents/${agentId}/messages`,
    {
      messageId: crypto.randomUUID(),
      text: 'second',
      attachments: [],
    },
    202,
  );
  const session = await until('the model to get the second message', () =>
    machine.runtime.sessions.find((s) => s.sent.includes('second')),
  );
  await until(
    'the hub agent running',
    async () => (await hub.repos.agents.findById(agentId))?.status === 'running',
  );
  two.cutLink();
  await until('the link down', async () => !(await two.linkOnline()), 15_000);

  // The worker lost its subscriber: a tool call fails now, not after the 120 s call timeout.
  const tool = session.spec.tools.find((t) => t.name === 'open_agents');
  // A call the cut overtakes fails with the restart text; once the worker has no subscriber, it
  // gets the "not available" text.
  await until(
    'a tool call to fail as host not available',
    async () => {
      const outcome = await tool?.handler({ agents: [{ title: 'x', prompt: 'y' }] });
      expect(outcome).toMatchObject({ isError: true });
      return JSON.stringify(outcome).includes('not available') || undefined;
    },
    45_000,
  );
  expect(Date.now() - before).toBeLessThan(45_000);

  // The turn finishes on the machine; the hub neither resets the agent nor writes a notice.
  session.emit({
    type: 'entry',
    entry: { id: `a:${crypto.randomUUID()}` as EntryId, kind: 'assistant_text', text: 'two' },
  });
  session.endTurn();
  await until('the machine agent idle', () => idle(machine, agentId));
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect((await hub.repos.agents.findById(agentId))?.status).toBe('running');
  expect(hub.workerExits).toHaveLength(0);

  // Back online: the hub adopts the worker and applies what the machine wrote.
  two.restoreLink();
  await until('the hub to catch up', () => idle(hub, agentId), 20_000);
  await two.runTurn(hub, agentId, 'third', 'three', machine);
  expect(machine.workers().size).toBe(1);
  expect(hub.workerExits).toHaveLength(0);
});

it('tells the hub once when a machine agent’s worker dies mid-turn', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'first', 'one', machine);
  await hub.call(
    'POST',
    `/api/agents/${agentId}/messages`,
    {
      messageId: crypto.randomUUID(),
      text: 'second',
      attachments: [],
    },
    202,
  );
  await until('the model to get the second message', () =>
    machine.runtime.sessions.find((s) => s.sent.includes('second')),
  );
  await until(
    'the hub agent running',
    async () => (await hub.repos.agents.findById(agentId))?.status === 'running',
  );

  // The process dies without a word: the agent row still says it is mid-turn.
  await machine.workers().get(agentId)?.shutdown('killed');
  await machine.database.db
    .updateTable('agents')
    .set({ status: 'running' })
    .where('id', '=', agentId)
    .execute();

  await until('the hub to hear the worker died', () => hub.workerExits.length > 0, 20_000);
  await until('the hub agent idle', () => idle(hub, agentId), 20_000);
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(hub.workerExits).toHaveLength(1);
  expect(hub.workerExits[0]?.agentId).toBe(agentId);
  // The notice is the machine's, copied to the hub.
  const notices = (await hub.repos.marks.listByAgent(agentId)).filter((m) => m.kind === 'notice');
  expect(notices.map((n) => n.data['text'])).toContain('Interrupted: the agent process stopped.');
});

it('puts a fork of a machine agent in place on the machine only', async () => {
  const { two, hub, machine, agentId, projectId } = await setup();
  await two.runTurn(hub, agentId, 'first', 'one', machine);
  const forkId = newAgentId();
  const original = await hub.repos.agents.findById(agentId);
  if (!original) throw new Error('no original');
  await hub.repos.agents.insert({
    ...original,
    id: forkId,
    title: 'Fork',
    claudeSessionId: null,
    forkedFrom: {
      agentId,
      entryId: 'a:x' as EntryId,
      title: original.title,
      at: original.createdAt,
    },
  });
  const status = await new Promise<{ code: number; body: string }>((resolve, reject) => {
    const req = request(
      {
        socketPath: join(hub.dir, 'host.sock'),
        path: `/internal/agents/${forkId}/fork`,
        method: 'POST',
      },
      (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString()));
        res.on('end', () => {
          resolve({ code: res.statusCode ?? 0, body });
        });
      },
    );
    req.on('error', reject);
    req.end('{}');
  });
  // The machine got the fork's row and put the conversation in place there; the hub holds
  // only what the machine's outbox copied, so both sides' marks and sessions are the same.
  expect(status.code).toBe(202);
  expect(await machine.repos.agents.findById(forkId)).toMatchObject({ projectId });
  const copy = async (b: Board) => ({
    marks: (await b.repos.marks.listByAgent(forkId)).map((m) => [m.id, m.seq]),
    sessions: (await b.repos.sessions.listByAgent(forkId)).map((x) => x.claudeSessionId),
  });
  await until('the hub to hold what the machine wrote', async () => {
    const [h, m] = [await copy(hub), await copy(machine)];
    return JSON.stringify(h) === JSON.stringify(m);
  });
});

it('delivers task signals written while the link was cut, in order, to the hub after it returns', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'first', 'one', machine);
  two.cutLink();
  await until('the link down', async () => !(await two.linkOnline()), 15_000);

  // What a worker writes on a machine before it quiet-exits.
  const signals = [
    { kind: 'turn_started' },
    { kind: 'compacted', trigger: 'auto' },
    { kind: 'compacted', trigger: 'manual' },
  ] as const;
  for (const signal of signals) {
    await machine.repos.outbox.append({
      tbl: 'task_signal',
      op: 'signal',
      key: agentId,
      row: { agent_id: agentId, signal },
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(hub.taskSignals).toHaveLength(0);

  two.restoreLink();
  await until('the hub to hear the signals', () => hub.taskSignals.length >= 3, 20_000);
  expect(hub.taskSignals.map((s) => s.signal)).toEqual(signals);
  expect(hub.taskSignals.every((s) => s.agentId === agentId)).toBe(true);
});
