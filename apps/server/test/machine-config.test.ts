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
  // The machine holds the project and the agent once the hub pushed them (the first message
  // would also write them as it starts the worker).
  return { two, hub, machine, ...chat };
};

const titleOn = async (board: Board, agentId: AgentId) =>
  (await board.repos.agents.findById(agentId))?.title;

interface EntriesResponse {
  entries: { kind: string; text?: string }[];
}

it('reads a machine agent’s transcript from the machine, and says so when the machine is offline', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'hello', 'hi there', machine);

  // The hub's host holds no session files of the agent: its entries come from the machine.
  const { entries } = await hub.call<EntriesResponse>('GET', `/api/agents/${agentId}/entries`);
  expect(entries.map((e) => e.text)).toContain('hi there');

  two.cutLink();
  await until('the link down', async () => !(await two.linkOnline()), 5_000);
  const res = await fetch(`${hub.url()}/api/agents/${agentId}/entries`);
  expect(res.status).toBe(503);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
    'machine_unavailable',
  );
});

it('pushes a rename to the machine and never shows the old title again', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'first', 'one', machine);
  const old = await titleOn(hub, agentId);

  await hub.call(
    'POST',
    `/api/agents/${agentId}/messages`,
    { messageId: crypto.randomUUID(), text: 'second', attachments: [] },
    202,
  );
  const session = await until('the model to get the second message', () =>
    machine.runtime.sessions.find((s) => s.sent.includes('second')),
  );
  // Renamed during the turn.
  await hub.call('PATCH', `/api/agents/${agentId}`, { title: 'Renamed on the hub' });
  await until('the machine to hold the new title', async () => {
    return (await titleOn(machine, agentId)) === 'Renamed on the hub';
  });
  session.emit({
    type: 'entry',
    entry: { id: `a:${crypto.randomUUID()}` as EntryId, kind: 'assistant_text', text: 'two' },
  });
  session.endTurn();
  await until(
    'the hub agent idle',
    async () => (await hub.repos.agents.findById(agentId))?.status === 'idle',
  );
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(old).not.toBe('Renamed on the hub');
  expect(await titleOn(hub, agentId)).toBe('Renamed on the hub');
  expect(await titleOn(machine, agentId)).toBe('Renamed on the hub');
});

it('gives the machine’s worker the task id when a machine chat is turned into a task mid-turn', async () => {
  const { two, hub, machine, agentId } = await setup();
  await two.runTurn(hub, agentId, 'first', 'one', machine);
  await hub.call(
    'POST',
    `/api/agents/${agentId}/messages`,
    { messageId: crypto.randomUUID(), text: 'second', attachments: [] },
    202,
  );
  const session = await until('the model to get the second message', () =>
    machine.runtime.sessions.find((s) => s.sent.includes('second')),
  );
  const create = session.spec.tools.find((t) => t.name === 'task_create');
  const outcome = await create?.handler({ tasks: [{ title: 'Kept work' }], adopt: true });
  expect(outcome).not.toMatchObject({ isError: true });
  const taskId = (await hub.repos.agents.findById(agentId))?.taskId;
  expect(taskId).toBeTruthy();
  await until(
    'the machine row to hold the task',
    async () => (await machine.repos.agents.findById(agentId))?.taskId === taskId,
  );
  session.endTurn();
});

it('refuses a machine agent’s message to a hub agent while allowAgents is off, and allows it when on', async () => {
  const { two, hub, machine, agentId } = await setup();
  const target: AgentId = (await two.newChat(hub)).agentId;
  await two.runTurn(hub, agentId, 'first', 'one', machine);
  const session = machine.runtime.sessions.at(-1);
  const read = session?.spec.tools.find((t) => t.name === 'agent_read');
  const reach = async (): Promise<string> =>
    JSON.stringify(await read?.handler({ agentId: target }));

  // A machine is paired with allowAgents off.
  expect(await reach()).toContain('not allowed');
  // Its own machine's agents stay reachable.
  expect(JSON.stringify(await read?.handler({ agentId }))).not.toContain('not allowed');
  await hub.call('PATCH', `/api/machines/${two.machineId}`, { allowAgents: true });
  expect(await reach()).not.toContain('not allowed');
}, 30_000);
