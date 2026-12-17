import { enableOutboxCapture } from '@modelboard/core';
import type { EntryId } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, expect, it } from 'vitest';
import { startTwoBoards, until } from './two-boards.ts';
import type { Board, TwoBoards } from './two-boards.ts';

let boards: TwoBoards | null = null;
afterEach(async () => {
  await boards?.close();
  boards = null;
});

/** Copies a project and its agent from one board's database to another's. */
const copyChat = async (from: Board, to: Board, projectId: string, machineId: string | null) => {
  const project = await from.database.db
    .selectFrom('projects')
    .selectAll()
    .where('id', '=', projectId)
    .executeTakeFirstOrThrow();
  await to.database.db
    .insertInto('projects')
    .values({ ...project, machine_id: machineId })
    .execute();
  for (const table of ['boards', 'agents'] as const) {
    const rows = await from.database.db
      .selectFrom(table)
      .selectAll()
      .where('project_id', '=', projectId)
      .execute();
    for (const row of rows) {
      // `workspace_id` is generated.
      const values = { ...row } as Record<string, unknown>;
      delete values['workspace_id'];
      await to.database.db
        .insertInto(table)
        .values(values as never)
        .execute();
    }
  }
};

const write = (machine: Board, agentId: string, i: number) =>
  sql`update agents set input_tokens = ${i}, last_activity_at = ${new Date(i * 1000).toISOString()},
    updated_at = ${new Date(i * 1000).toISOString()} where id = ${agentId}`.execute(
    machine.database.db,
  );

const mark = (machine: Board, agentId: string, i: number) =>
  machine.repos.marks.insert({
    id: `m${String(i)}` as EntryId,
    agentId: agentId as never,
    kind: 'notice',
    sessionOrdinal: null,
    afterEntryId: null,
    claudeUuid: null,
    blockIndex: null,
    data: { text: `note ${String(i)}` },
    createdAt: new Date(i * 1000).toISOString() as never,
  });

it('streams a machine outbox to the hub: fast, across a cut link and a hub host restart, refusing foreign agents', async () => {
  boards = await startTwoBoards({ outboxRefreshMs: 50 });
  const { hub, machine, machineId } = boards;
  await boards.setMachineMode('runner');

  // The machine's agent exists on both boards; the hub's project says it runs on the machine.
  const mine = await boards.newChat(machine);
  await copyChat(machine, hub, mine.projectId, machineId);
  // A hub agent the machine also writes to: not the machine's.
  const foreign = await boards.newChat(hub);
  await copyChat(hub, machine, foreign.projectId, null);
  await enableOutboxCapture(machine.database);

  // The first op reaches the hub within a second: nothing polls over the link.
  const started = Date.now();
  await write(machine, mine.agentId, 1);
  await until(
    'the first op on the hub',
    async () => {
      const agent = await hub.repos.agents.findById(mine.agentId);
      return agent?.usage.inputTokens === 1;
    },
    1_000,
  );
  expect(Date.now() - started).toBeLessThan(1_000);

  await write(machine, foreign.agentId, 99);

  for (let i = 2; i <= 100; i++) {
    await write(machine, mine.agentId, i);
    if (i % 10 === 0) await mark(machine, mine.agentId, i);
  }
  // Cut the link mid-stream, write on, restart the hub's host, restore the link.
  boards.cutLink();
  await until('the link down', async () => !(await boards?.linkOnline()), 15_000);
  for (let i = 101; i <= 200; i++) {
    await write(machine, mine.agentId, i);
    if (i % 10 === 0) await mark(machine, mine.agentId, i);
  }
  await hub.restartHost();
  boards.restoreLink();

  await until(
    'the hub to catch up',
    async () => (await hub.repos.agents.findById(mine.agentId))?.usage.inputTokens === 200,
    20_000,
  );
  const ids = async (b: Board) =>
    (await b.repos.marks.listByAgent(mine.agentId)).map((m) => [m.id, m.seq]);
  await until(
    'marks to match',
    async () => {
      const [h, m] = [await ids(hub), await ids(machine)];
      return h.length === 20 && JSON.stringify(h) === JSON.stringify(m);
    },
    20_000,
  );
  const hubAgent = await hub.repos.agents.findById(mine.agentId);
  const machineAgent = await machine.repos.agents.findById(mine.agentId);
  expect(hubAgent).toMatchObject({ lastActivityAt: machineAgent?.lastActivityAt });
  // The foreign agent's op was refused.
  expect(await hub.repos.agents.findById(foreign.agentId)).toMatchObject({
    usage: { inputTokens: 0 },
  });
  // The hub acked what it applied, so the machine's outbox drains.
  await until(
    'the machine outbox to drain',
    async () => (await machine.repos.outbox.after(0, 1)).length === 0,
    15_000,
  );
});
