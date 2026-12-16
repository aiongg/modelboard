import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newAgentId, newProjectId } from '@modelboard/shared';
import type {
  CreateAgentResponse,
  ListMachinesResponse,
  ListProjectsResponse,
  ProjectId,
  ProjectResponse,
} from '@modelboard/shared';
import { afterEach, expect, it } from 'vitest';
import { startTwoBoards, until } from './two-boards.ts';
import type { Board, TwoBoards } from './two-boards.ts';

let boards: TwoBoards | null = null;
afterEach(async () => {
  await boards?.close();
  boards = null;
});

it('pairs a machine with a hub, runs a turn on each, and gets the link back after a cut and a hub restart', async () => {
  boards = await startTwoBoards();
  const { hub, machine } = boards;
  expect(await boards.linkOnline()).toBe(true);

  for (const board of [hub, machine]) {
    const { agentId } = await boards.newChat(board);
    await boards.runTurn(board, agentId, `hello ${board.name}`, `hi from ${board.name}`);
    const agent = await board.repos.agents.findById(agentId);
    expect(agent).toMatchObject({ status: 'idle' });
    // Each board's database holds only its own agents.
    const other = board === hub ? machine : hub;
    expect(await other.repos.agents.findById(agentId)).toBeUndefined();
  }

  boards.cutLink();
  await expect.poll(() => boards?.linkOnline(), { timeout: 5_000 }).toBe(false);
  await hub.restartApi();
  boards.restoreLink();
  await boards.waitForLink();

  // A host restart keeps the board working.
  await machine.restartHost();
  const { agentId } = await boards.newChat(machine);
  await boards.runTurn(machine, agentId, 'after restart');
});

/** Opens a folder of `board`'s scratch folder as a project on it. */
const openFolder = async (board: Board, name: string): Promise<ProjectId> => {
  const folder = join(board.dir, name);
  mkdirSync(folder);
  const { project } = await board.call<ProjectResponse>(
    'POST',
    '/api/projects',
    { id: newProjectId(), path: folder },
    201,
  );
  return project.id;
};

/** The machine as the hub's registry file holds it. */
const registered = (hub: Board, machineId: string) =>
  (
    JSON.parse(readFileSync(join(hub.dir, 'paired-machines.json'), 'utf8')) as {
      machines: { id: string; mode: string; moveOnLink: boolean }[];
    }
  ).machines.find((m) => m.id === machineId);

it('moves a newly paired machine to runner mode with its projects, and runs a new chat there', async () => {
  let earlier: ProjectId | undefined;
  boards = await startTwoBoards({
    outboxRefreshMs: 50,
    pairing: 'runner',
    beforePair: async (machine) => {
      earlier = await openFolder(machine, 'earlier');
    },
  });
  const { hub, machine, machineId } = boards;
  await until(
    'the machine in runner mode',
    async () => {
      const { machines } = await hub.call<ListMachinesResponse>('GET', '/api/machines');
      const found = machines.find((m) => m.id === machineId);
      if (found?.move?.phase === 'failed') throw new Error(found.move.error);
      return found?.mode === 'runner' && found.move === undefined && found.online;
    },
    20_000,
  );
  await machine.restarted();
  expect(registered(hub, machineId)).toMatchObject({ mode: 'runner', moveOnLink: false });

  // The project the machine had before it paired is on the hub, as the machine's.
  const { projects } = await hub.call<ListProjectsResponse>('GET', '/api/projects');
  expect(projects.find((p) => p.id === earlier)?.machineId).toBe(machineId);

  const { agent } = await hub.call<CreateAgentResponse>(
    'POST',
    `/api/projects/${earlier ?? ''}/agents`,
    { agentId: newAgentId() },
    201,
  );
  await boards.runTurn(hub, agent.id, 'hello', 'hi from the machine', machine);
  expect(hub.workers().size).toBe(0);
  expect(machine.workers().has(agent.id)).toBe(true);
});

it('leaves a newly paired machine that holds chats in instance mode, for the owner to move', async () => {
  boards = await startTwoBoards({
    pairing: 'runner',
    beforePair: async (machine) => {
      const projectId = await openFolder(machine, 'busy');
      await machine.call(
        'POST',
        `/api/projects/${projectId}/agents`,
        { agentId: newAgentId() },
        201,
      );
    },
  });
  const { hub, machineId } = boards;
  await until('the hub to look at the machine', () =>
    registered(hub, machineId)?.moveOnLink === false ? true : undefined,
  );
  expect(registered(hub, machineId)?.mode).toBe('instance');
});
