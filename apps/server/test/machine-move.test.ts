import { randomUUID } from 'node:crypto';
import { newAgentId, newMessageId, newTaskId, RUNNER_SIGNALS_PROTOCOL } from '@modelboard/shared';
import type {
  AgentId,
  BoardSnapshotResponse,
  CreateAgentResponse,
  EntryId,
  ListMachinesResponse,
  ListTasksResponse,
  MachineMovePreview,
  MachineSummary,
  ProjectId,
} from '@modelboard/shared';
import { afterEach, expect, it } from 'vitest';
import { startTwoBoards, until } from './two-boards.ts';
import type { Board, TwoBoards } from './two-boards.ts';

let boards: TwoBoards | null = null;
afterEach(async () => {
  await boards?.close();
  boards = null;
});

/** The tasks and chats of a project, as the hub shows them under `prefix`. */
const listed = async (hub: Board, prefix: string, projectId: ProjectId) => {
  const { agents } = await hub.call<BoardSnapshotResponse>(
    'GET',
    `${prefix}/projects/${projectId}/board`,
  );
  const { tasks } = await hub.call<ListTasksResponse>(
    'GET',
    `${prefix}/projects/${projectId}/tasks`,
  );
  return {
    agents: agents.map((a) => `${a.id} ${a.title}`).toSorted(),
    tasks: tasks.map((t) => `${t.id} ${t.title}`).toSorted(),
  };
};

const usageOf = async (board: Board, agentId: AgentId) =>
  JSON.stringify((await board.repos.agents.findById(agentId))?.usage);

it('moves a machine to the hub: an idle earlier-release worker stops, a turn under way finishes, and a write refused during the pause is sent once after', async () => {
  const two = await startTwoBoards({ outboxRefreshMs: 50 });
  boards = two;
  const { hub, machine, machineId } = two;
  const summary = async (): Promise<MachineSummary> => {
    const { machines } = await hub.call<ListMachinesResponse>('GET', '/api/machines');
    const found = machines.find((m) => m.id === machineId);
    if (!found) throw new Error('The machine is not listed');
    return found;
  };
  expect((await summary()).mode).toBe('instance');

  // A chat whose worker is of a release from before the runner protocol, idle after a turn.
  const { projectId, agentId: old } = await two.newChat(machine);
  machine.workerProtocols.set(old, RUNNER_SIGNALS_PROTOCOL - 1);
  await two.runTurn(machine, old, 'old hello', 'old reply');
  // A chat on the current release, and a task.
  const { agent } = await machine.call<CreateAgentResponse>(
    'POST',
    `/api/projects/${projectId}/agents`,
    { agentId: newAgentId() },
    201,
  );
  const current = agent.id;
  await two.runTurn(machine, current, 'first', 'one');
  await machine.call(
    'POST',
    `/api/projects/${projectId}/tasks`,
    { id: newTaskId(), title: 'Carried over' },
    201,
  );
  const before = await listed(hub, `/api/machines/${machineId}`, projectId);
  expect(before.agents).toHaveLength(2);
  expect(before.tasks).toHaveLength(1);

  // The current chat's next turn is under way when the move starts.
  await machine.call(
    'POST',
    `/api/agents/${current}/messages`,
    { messageId: newMessageId(), text: 'long', attachments: [] },
    202,
  );
  const session = await until('the model to get "long"', () =>
    machine.runtime.sessions.find((s) => s.sent.includes('long')),
  );
  const usageBefore = await usageOf(machine, current);

  const preview = await hub.call<MachineMovePreview>(
    'GET',
    `/api/machines/${machineId}/move/preview`,
  );
  expect(preview.refusal).toBeUndefined();
  expect(preview.preview?.counts['agents']).toBe(2);
  expect(preview.preview?.projects.map((p) => p.id)).toEqual([projectId]);

  const release = machine.holdRestart();
  const started = await hub.call<MachineSummary>(
    'POST',
    `/api/machines/${machineId}/move`,
    {},
    202,
  );
  expect(started.move?.phase).toBeDefined();
  // The machine's host stopped for the restart; its API waits to restart.
  // An earlier release's worker exits a few seconds after it was stopped.
  await until('the restart', async () => (await summary()).move?.phase === 'restarting', 15_000);
  expect((await summary()).mode).toBe('moving');
  expect(machine.workers().has(old)).toBe(false);

  // A write for the machine waits in the browser while it moves.
  const queued = { messageId: newMessageId(), text: 'queued in the pause', attachments: [] };
  const refused = await hub.call<{ error: { code: string } }>(
    'POST',
    `/api/machines/${machineId}/agents/${old}/messages`,
    queued,
    503,
  );
  expect(refused.error.code).toBe('machine_moving');
  // Reads still pass through.
  await hub.call('GET', `/api/machines/${machineId}/projects/${projectId}/board`);
  // So does a second move, refused.
  const again = await hub.call<MachineMovePreview>(
    'GET',
    `/api/machines/${machineId}/move/preview`,
  );
  expect(again.refusal).toMatch(/is moving/);

  release();
  await machine.restarted();
  await until(
    'the move to finish',
    async () => {
      const m = await summary();
      if (m.move?.phase === 'failed') throw new Error(m.move.error);
      return m.mode === 'runner' && m.move === undefined;
    },
    20_000,
  );

  // The hub lists the same tasks and chats from its own database.
  expect(await listed(hub, '/api', projectId)).toEqual(before);
  // A device still addressing the machine gets an error it retries.
  const stale = await hub.call<{ error: { code: string } }>(
    'GET',
    `/api/machines/${machineId}/projects/${projectId}/board`,
    undefined,
    503,
  );
  expect(stale.error.code).toBe('machine_moving');

  // The turn that ran through the move finishes, and the hub shows its result.
  session.emit({
    type: 'entry',
    entry: { id: `a:${randomUUID()}` as EntryId, kind: 'assistant_text', text: 'long result' },
  });
  session.endTurn();
  await until('the hub to show the turn done', async () => {
    const onHub = await hub.repos.agents.findById(current);
    return onHub?.status === 'idle' && (await usageOf(hub, current)) !== usageBefore;
  });

  // The refused write, sent again to the hub, reaches the chat once, on the current release.
  machine.workerProtocols.delete(old);
  await hub.call('POST', `/api/agents/${old}/messages`, queued, 202);
  const next = await until('the model to get the queued message', () =>
    machine.runtime.sessions.find((s) => s.sent.includes(queued.text)),
  );
  next.emit({
    type: 'entry',
    entry: { id: `a:${randomUUID()}` as EntryId, kind: 'assistant_text', text: 'got it' },
  });
  next.endTurn();
  await until(
    'the queued turn to finish',
    async () => (await hub.repos.agents.findById(old))?.status === 'idle',
  );
  const deliveries = machine.runtime.sessions
    .flatMap((s) => s.sent)
    .filter((text) => text === queued.text);
  expect(deliveries).toHaveLength(1);
  expect(hub.runtime.sessions).toHaveLength(0);
}, 60_000);
