import { randomUUID } from 'node:crypto';
import { newAgentId, newProjectId } from '@modelboard/shared';
import type { AgentId, BoardEvent, ProjectEvent, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { makeBoardSlotUseCases, makeUseCases } from '../src/index.ts';
import { migrateTestDatabase, openTestDatabase, testDialects } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';

let database: TestDatabase;
let cleanup = (): void => undefined;

afterEach(async () => {
  cleanup();
  await database.close();
});

describe.each(testDialects)('closed chats (%s)', (dialect) => {
  it('migration 0016 closes the chats whose window was closed', async () => {
    database = await openTestDatabase(dialect, { migrate: false });
    await migrateTestDatabase(database, '0015_search');
    const db = database.db as never;
    const at = new Date().toISOString();
    const project = randomUUID();
    const board = randomUUID();
    await sql`
      insert into projects (id, path, open, tab_index, created_at, last_opened_at, key, color)
      values (${project}, '/srv/p', 1, null, ${at}, ${at}, 'P', 'blue')
    `.execute(db);
    await sql`
      insert into boards (id, project_id, created_at, updated_at)
      values (${board}, ${project}, ${at}, ${at})
    `.execute(db);
    const agent = async (taskId: string | null): Promise<string> => {
      const id = randomUUID();
      await sql`
        insert into agents (id, project_id, title, model, effort, account, parent_agent_id,
          claude_session_id, status, last_activity_at, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_usd, created_at, updated_at, task_id)
        values (${id}, ${project}, 'A', 'opus', 'high', null, null, null, 'idle', null,
          0, 0, 0, 0, 0, ${at}, ${at}, ${taskId})
      `.execute(db);
      return id;
    };
    const withWindow = await agent(null);
    const windowless = await agent(null);
    const session = await agent(randomUUID());
    await sql`
      insert into board_items (id, board_id, kind, x, y, width, height, z, data, created_at,
        updated_at, agent_id)
      values (${randomUUID()}, ${board}, 'agent', 0, 0, 400, 300, 0,
        ${JSON.stringify({ agentId: withWindow })}, ${at}, ${at}, ${withWindow})
    `.execute(db);

    await migrateTestDatabase(database);

    const { rows } = await sql<{ id: string; closed_at: string | null }>`
      select id, closed_at from agents
    `.execute(db);
    const closed = new Map(rows.map((r) => [r.id, r.closed_at !== null]));
    expect(closed).toEqual(
      new Map([
        [withWindow, false],
        [windowless, true],
        [session, false],
      ]),
    );
    const { rows: windows } = await sql`
      select id from board_items where kind = 'agent'
    `.execute(db);
    expect(windows).toEqual([]);
  });

  it('a closed chat leaves the lists, peers and the board until reopened', async () => {
    database = await openTestDatabase(dialect);
    const t = testUseCases(database);
    cleanup = () => {
      t.cleanup();
    };
    const published: ProjectEvent[] = [];
    const boardPublished: BoardEvent[] = [];
    const deps = {
      ...t.deps,
      events: { publish: (_p: unknown, e: ProjectEvent) => published.push(e) },
      boardEvents: { publishBoard: (e: BoardEvent) => boardPublished.push(e) },
    };
    const useCases = makeUseCases(deps);
    const slots = makeBoardSlotUseCases({ ...deps, events: deps.boardEvents });
    const { project } = await useCases.projects.openProject({ id: newProjectId(), path: '~/proj' });
    const chat = async (): Promise<AgentId> =>
      (await useCases.agents.createAgent(project.id, { agentId: newAgentId() })).agent.id;
    const kept = await chat();
    const closing = await chat();
    for (const id of [kept, closing]) {
      // Each has finished a turn, so the activity list carries it.
      const agent = await useCases.agents.getAgent(id);
      await deps.repos.agents.updateRuntime(
        id,
        { ...agent, lastActivityAt: new Date().toISOString() as Timestamp },
        agent.updatedAt,
      );
    }
    await slots.place({ kind: 'chat', id: closing, machine: null }, 0);

    const ids = async () => ({
      chats: (await useCases.tasks.readFeed()).chats.map((a) => a.id).sort(),
      activity: (await useCases.agents.listChatActivity()).map((a) => a.id).sort(),
      peers: (await useCases.agents.listForPeers()).map((a) => a.id).sort(),
    });
    const both = [kept, closing].sort();
    expect(await ids()).toEqual({ chats: both, activity: both, peers: both });

    published.length = 0;
    boardPublished.length = 0;
    const closed = await useCases.agents.closeChat(closing);
    expect(closed.closedAt).not.toBeNull();
    expect(await ids()).toEqual({ chats: [kept], activity: [kept], peers: [kept] });
    expect(await slots.listSlots()).toEqual([]);
    expect(published).toEqual([{ type: 'agent.upserted', agent: closed }]);
    expect(boardPublished).toEqual([{ type: 'board.slots', slots: [] }]);
    await expect(useCases.agents.readForPeer(closing)).rejects.toThrow('not found');

    // A retry changes nothing and publishes nothing.
    published.length = 0;
    boardPublished.length = 0;
    expect(await useCases.agents.closeChat(closing)).toEqual(closed);
    expect(published).toEqual([]);
    expect(boardPublished).toEqual([]);

    const reopened = await useCases.agents.reopenChat(closing);
    expect(reopened.closedAt).toBeNull();
    expect(await ids()).toEqual({ chats: both, activity: both, peers: both });
  });

  it('a close requested before the chat was reopened leaves it open', async () => {
    database = await openTestDatabase(dialect);
    const t = testUseCases(database);
    cleanup = () => {
      t.cleanup();
    };
    const useCases = makeUseCases(t.deps);
    const { project } = await useCases.projects.openProject({ id: newProjectId(), path: '~/proj' });
    const id = (await useCases.agents.createAgent(project.id, { agentId: newAgentId() })).agent.id;
    const requestedAt = new Date(Date.now() - 120_000).toISOString() as Timestamp;
    await useCases.agents.closeChat(id);
    const reopened = await useCases.agents.reopenChat(id);

    // The late close finds the chat changed since the owner closed it.
    expect(await useCases.agents.closeChat(id, requestedAt)).toEqual(reopened);
    expect((await useCases.agents.getAgent(id)).closedAt).toBeNull();

    // A device clock a little behind the server's still closes it.
    const behind = new Date(Date.now() - 30_000).toISOString() as Timestamp;
    expect((await useCases.agents.closeChat(id, behind)).closedAt).not.toBeNull();
  });
});
