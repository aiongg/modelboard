import { afterEach, expect, it } from 'vitest';
import { startTwoBoards } from './two-boards.ts';
import type { TwoBoards } from './two-boards.ts';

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
