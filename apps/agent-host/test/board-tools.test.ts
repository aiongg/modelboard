import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardOperations,
  makeUseCases,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_GITHUB,
  NO_TRANSCRIPTS,
  NO_GIT,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import { newAgentId, newProjectId, newTaskId } from '@modelboard/shared';
import type { Timestamp } from '@modelboard/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { forwardedHostTools, hostTools } from '../src/tools/index.ts';

const db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;

afterEach(async () => {
  await db.destroy();
});

describe('board tools', () => {
  it('match what workers offer and hand a stale writer the current note', async () => {
    await runMigrations({ db, dialect: 'sqlite' });
    const deps = {
      repos: createRepositories(db),
      tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
      clock: systemClock,
      events: { publish: () => undefined },
      boardEvents: { publishBoard: () => undefined },
      fs: new NodeFileSystem('/'),
      accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve('/x') },
      quota: NO_QUOTA,
      textSearch: NO_TEXT_SEARCH,
      github: NO_GITHUB,
      transcripts: NO_TRANSCRIPTS,
      git: NO_GIT,
    };
    const useCases = makeUseCases(deps);
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '/',
    });
    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
    });
    const tools = hostTools(
      {
        spawnAgents: useCases.spawnAgents,
        board: makeBoardOperations(deps, { quietMs: 0 }),
        repos: deps.repos,
        tasks: useCases.tasks,
        taskSessions: useCases.taskSessions,
        clock: systemClock,
        onHandoff: () => Promise.resolve(),
        sendMessage: () => Promise.resolve(),
        stop: () => Promise.resolve(),
        peer: () => Promise.reject(new Error('no peer api in this test')),
      },
      agent.id,
    );
    const forwarded = forwardedHostTools(() => Promise.resolve({ text: '' }));
    // The host still runs `report` and `ask` for workers on earlier releases; workers no longer
    // offer them.
    expect(forwarded.map((t) => [t.name, t.description])).toEqual(
      tools.filter((t) => !['report', 'ask'].includes(t.name)).map((t) => [t.name, t.description]),
    );
    const create = tools.find((t) => t.name === 'board_create');
    expect(create?.description).toContain('note { text: Markdown text');
    const update = tools.find((t) => t.name === 'board_update');
    expect(update?.description).toContain('note { text (optional): Markdown text');

    const call = async (name: string, args: unknown) => {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new Error(name);
      return tool.handler(args);
    };
    const created = await call('board_create', { kind: 'note', data: { text: 'one' } });
    const { itemId, version } = JSON.parse(created.text) as { itemId: string; version: string };
    await call('board_update', { itemId, version, data: { text: 'two' } });
    const stale = await call('board_update', { itemId, version, data: { text: 'three' } });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('"text":"two"');
    expect((await call('board_update', { itemId, data: { text: 'x' } })).text).toContain('version');

    expect(create?.description).toContain('itemNotes (optional)');
    expect(update?.description).toContain('replaces the whole record');
    const gh = await call('board_create', {
      kind: 'github',
      data: {
        repo: 'a/b',
        items: [1, 2],
        title: 'Release',
        note: '**ship**',
        itemNotes: { '2': 'blocked' },
      },
    });
    const made = JSON.parse(gh.text) as { itemId: string; version: string };
    const changed = await call('board_update', {
      itemId: made.itemId,
      version: made.version,
      data: { items: [1, 2, 3] },
    });
    expect(changed.isError).toBeUndefined();
    const read = await call('board_read', { itemId: made.itemId });
    expect(read.text).toContain('"title":"Release"');
    expect(read.text).toContain('"note":"**ship**"');
    expect(read.text).toContain('"itemNotes":{"2":"blocked"}');
    expect(read.text).toContain('"items":[1,2,3]');
    const bad = await call('board_create', {
      kind: 'github',
      data: { repo: 'a/b', items: [], itemNotes: { x: 'no' } },
    });
    expect(bad.isError).toBe(true);

    // Arguments of earlier releases for canvas positions are ignored.
    const moved = await call('board_update', { itemId, rect: { x: 600 } });
    expect(moved.isError).toBeUndefined();
    const near = await call('board_create', { kind: 'note', data: { text: 'n' }, near: itemId });
    expect(near.isError).toBeUndefined();

    // A session's card goes on its task, journalled.
    const { task } = await useCases.tasks.createTask(
      project.id,
      { id: newTaskId(), title: 'Work' },
      'owner',
    );
    await deps.repos.agents.setTask(agent.id, task.id, null, new Date().toISOString() as Timestamp);
    const posted = await call('board_create', { kind: 'note', data: { text: 'on the task' } });
    const card = JSON.parse(posted.text) as { itemId: string; taskId: string };
    expect(card.taskId).toBe(task.id);
    const detail = await useCases.tasks.getTask(task.id);
    expect(detail.cards.map((c) => c.id)).toEqual([card.itemId]);
    expect(detail.journal.map((e) => e.type)).toContain('card_posted');
  });
});
