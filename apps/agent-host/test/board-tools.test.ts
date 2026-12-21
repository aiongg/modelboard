import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardOperations,
  localIoDeps,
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
import { noPeers, noRunConfig } from './fakes.ts';
import { forwardedHostTools, hostTools } from '../src/tools/index.ts';
import { LEGACY_TOOL_NAMES } from '../src/tools/legacy.ts';
import { GUIDE_TOPICS } from '../src/tools/guide.ts';
import { RETIRED_TASK_TOOLS } from '../src/tools/tasks.ts';

const db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;

afterEach(async () => {
  await db.destroy();
});

describe('guide', () => {
  it('has text for each topic its description names, and mentions only offered tools', async () => {
    const offered = forwardedHostTools(() => Promise.reject(new Error('asked the host')));
    const names = new Set(offered.map((t) => t.name));
    const guide = offered.find((t) => t.name === 'guide');
    const named = [...(guide?.description ?? '').matchAll(/`([\w-]+)`/g)].map((m) => m[1]);
    expect(named).toEqual(Object.keys(GUIDE_TOPICS));
    for (const topic of named) {
      const { text = '', isError } = (await guide?.handler({ topic })) ?? {};
      expect(isError).toBeUndefined();
      const calls = [...text.matchAll(/\b([a-z_]+)\(\{/g)].map((m) => m[1] ?? '');
      const snake = [...text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((m) => m[0]);
      const mentioned = [...calls, ...snake].filter((n) => n !== 'when_ready');
      expect(mentioned.length).toBeGreaterThan(0);
      expect(mentioned.filter((n) => !names.has(n))).toEqual([]);
    }
  });
});

describe('resource tools', () => {
  it('match what workers offer, scope to the task and still answer old names', async () => {
    await runMigrations({ db, dialect: 'sqlite' });
    const deps = {
      repos: createRepositories(db),
      tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
      clock: systemClock,
      events: { publish: () => undefined },
      boardEvents: { publishBoard: () => undefined },
      ...localIoDeps(createRepositories(db), {
        fs: new NodeFileSystem('/'),
        git: NO_GIT,
        github: NO_GITHUB,
        textSearch: NO_TEXT_SEARCH,
      }),
      accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve('/x') },
      quota: NO_QUOTA,
      transcripts: NO_TRANSCRIPTS,
    };
    const useCases = makeUseCases(deps);
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '/',
    });
    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
    });
    const toolsFor = () =>
      hostTools(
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
          peers: noPeers(),
          ...noRunConfig(),
        },
        agent.id,
      );
    let tools = toolsFor();
    const forwarded = forwardedHostTools(() => Promise.resolve({ text: '' }));
    // The host still runs retired tools for workers on earlier releases; workers no longer offer
    // them. A worker answers `guide` itself.
    expect(forwarded.filter((t) => t.name !== 'guide').map((t) => [t.name, t.description])).toEqual(
      tools
        .filter((t) => !LEGACY_TOOL_NAMES.has(t.name) && !RETIRED_TASK_TOOLS.has(t.name))
        .map((t) => [t.name, t.description]),
    );
    const create = tools.find((t) => t.name === 'resource_create');
    expect(create?.description).toContain('note { text: Markdown text');
    const update = tools.find((t) => t.name === 'resource_update');
    expect(update?.description).toContain('note { text (optional): Markdown text');

    const call = async (name: string, args: unknown) => {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new Error(name);
      return tool.handler(args);
    };
    interface Ref {
      resourceId: string;
      version: string;
      taskId: string;
    }
    // A chat's resources go on the project's Notes to-do.
    const created = await call('resource_create', { kind: 'note', data: { text: 'one' } });
    const { resourceId, version, taskId: notes } = JSON.parse(created.text) as Ref;
    await call('resource_update', { resourceId, version, data: { text: 'two' } });
    const stale = await call('resource_update', { resourceId, version, data: { text: 'three' } });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain('"text":"two"');
    const unversioned = await call('resource_update', { resourceId, data: { text: 'x' } });
    expect(unversioned.text).toContain('version');

    expect(create?.description).toContain('itemNotes (optional)');
    expect(update?.description).toContain('replaces the whole record');
    const gh = await call('resource_create', {
      kind: 'github',
      data: {
        repo: 'a/b',
        items: [1, 2],
        title: 'Release',
        note: '**ship**',
        itemNotes: { '2': 'blocked' },
      },
    });
    const made = JSON.parse(gh.text) as Ref;
    const changed = await call('resource_update', {
      resourceId: made.resourceId,
      version: made.version,
      data: { items: [1, 2, 3] },
    });
    expect(changed.isError).toBeUndefined();
    const read = await call('resource_read', { resourceId: made.resourceId });
    expect(read.text).toContain(`"resourceId":"${made.resourceId}"`);
    expect(read.text).toContain('"title":"Release"');
    expect(read.text).toContain('"note":"**ship**"');
    expect(read.text).toContain('"itemNotes":{"2":"blocked"}');
    expect(read.text).toContain('"items":[1,2,3]');
    const bad = await call('resource_create', {
      kind: 'github',
      data: { repo: 'a/b', items: [], itemNotes: { x: 'no' } },
    });
    expect(bad.isError).toBe(true);

    // A session's resources go on its task, journalled; it lists its own or the project's.
    const { task } = await useCases.tasks.createTask(
      project.id,
      { id: newTaskId(), title: 'Work' },
      'owner',
    );
    await deps.repos.agents.setTask(agent.id, task.id, null, new Date().toISOString() as Timestamp);
    tools = toolsFor();
    const posted = await call('resource_create', { kind: 'note', data: { text: 'on the task' } });
    const card = JSON.parse(posted.text) as Ref;
    expect(card.taskId).toBe(task.id);
    const detail = await useCases.tasks.getTask(task.id);
    expect(detail.cards.map((c) => c.id)).toEqual([card.resourceId]);
    expect(detail.journal.map((e) => e.type)).toContain('card_posted');
    const ids = async (args: object) =>
      (JSON.parse((await call('resource_list', args)).text) as { resources: Ref[] }).resources
        .map((r) => r.resourceId)
        .sort();
    expect(await ids({})).toEqual([card.resourceId]);
    expect(await ids({ scope: notes })).toEqual([resourceId, made.resourceId].sort());
    expect(await ids({ scope: 'project', kinds: ['note'] })).toEqual(
      [resourceId, card.resourceId].sort(),
    );
    // The Notes to-do is open to every session.
    const onNotes = await call('resource_update', {
      resourceId,
      edits: [{ old: 'two', new: '2' }],
    });
    expect(onNotes.isError).toBeUndefined();

    // Workers on earlier releases call the old names, with their arguments and answers.
    const old = await call('card_create', { kind: 'note', data: { text: 'old worker' } });
    const { cardId } = JSON.parse(old.text) as { cardId: string };
    expect((await call('card_read', { cardId })).text).toContain('old worker');
    const moved = await call('board_update', { itemId: cardId, rect: { x: 600 } });
    expect(moved.isError).toBeUndefined();
    const near = await call('board_create', { kind: 'note', data: { text: 'n' }, near: cardId });
    expect(near.isError).toBeUndefined();
  });
});
