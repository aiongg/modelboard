import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newAgentId, newItemId, newMessageId, newProjectId, openTabs } from '@modelboard/shared';
import type {
  Account,
  AgentEntryDraft,
  AgentEntryKind,
  AgentId,
  EntryId,
  PickupSnapshot,
  Timestamp,
  ProjectEvent,
  ProjectId,
} from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createRepositories,
  InvalidInputError,
  KyselyTransactionRunner,
  makeBoardOperations,
  localIoDeps,
  makeUseCases,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_GITHUB,
  NO_GIT,
  NOTES_TASK_TITLE,
  notesTaskId,
  NodeFileSystem,
  parseAccountTable,
  PathNotAllowedError,
  runMigrations,
  StaleVersionError,
  systemClock,
} from '../src/index.ts';
import type { TranscriptReader } from '../src/index.ts';

const ACCOUNTS: Account[] = [
  { name: 'a', label: 'a', identity: null, signedIn: null, active: false },
  { name: 'b', label: 'b', identity: 'b@example.com', signedIn: true, active: true },
];

let home: string;
let outside: string;
let db: ReturnType<typeof createDatabase>['db'];
let events: { projectId: string; event: ProjectEvent }[];

/** Stores a legacy chat row (the pickup tests read rows as their transcript). */
const seedLegacyRow = async (entry: AgentEntryDraft): Promise<void> => {
  const { id, agentId, kind, createdAt, ...fields } = entry;
  await sql`insert into agent_entries (id, agent_id, seq, kind, data, created_at)
    values (${id}, ${agentId},
      (select coalesce(max(seq), 0) + 1 from agent_entries where agent_id = ${agentId}),
      ${kind}, ${JSON.stringify(fields)}, ${createdAt})`.execute(db);
};

const setup = async () => {
  await runMigrations({ db, dialect: 'sqlite' });
  const fs = new NodeFileSystem(home);
  const repos = createRepositories(db);
  /** Reads the stored rows as the transcript. */
  const stored = async (agentId: AgentId, kinds?: readonly AgentEntryKind[]) =>
    (await repos.legacyEntries.listByAgent(agentId)).filter(
      (e) => kinds === undefined || kinds.includes(e.kind),
    );
  const transcripts: TranscriptReader = {
    listFirst: async (agentId, limit, kinds) => (await stored(agentId, kinds)).slice(0, limit),
    listRecent: async (agentId, limit, kinds) => (await stored(agentId, kinds)).slice(-limit),
    stepEntries: () => Promise.resolve([]),
    findEntry: async (agentId, entryId) =>
      (await stored(agentId)).find((e) => e.id === entryId) ?? null,
  };
  const deps = {
    repos,
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    clock: systemClock,
    events: {
      publish: (projectId: string, event: ProjectEvent) => {
        events.push({ projectId, event });
      },
    },
    boardEvents: { publishBoard: () => undefined },
    ...localIoDeps(repos, { fs, git: NO_GIT, github: NO_GITHUB, textSearch: NO_TEXT_SEARCH }),
    accounts: { list: () => Promise.resolve(ACCOUNTS), configDir: () => Promise.resolve('/x') },
    quota: NO_QUOTA,
    transcripts,
  };
  return { deps, useCases: makeUseCases(deps) };
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'modelboard-home-'));
  outside = mkdtempSync(join(tmpdir(), 'modelboard-outside-'));
  mkdirSync(join(home, 'proj', '.git'), { recursive: true });
  mkdirSync(join(home, 'other'));
  symlinkSync(join(home, 'proj'), join(home, 'proj-link'));
  symlinkSync(outside, join(home, 'escape'));
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
  events = [];
});

afterEach(async () => {
  await db.destroy();
  rmSync(home, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe('migrations', () => {
  it('migrates a 0001 database with a note, dropping the project-less board', async () => {
    await runMigrations({ db, dialect: 'sqlite' }, '0001_initial');
    const now = new Date().toISOString();
    await sql`insert into boards (id, name, created_at, updated_at) values ('b1', 'Old', ${now}, ${now})`.execute(
      db,
    );
    await sql`insert into notes (id, board_id, x, y, width, height, text, color, created_at, updated_at)
      values ('n1', 'b1', 0, 0, 200, 200, 'hi', 'yellow', ${now}, ${now})`.execute(db);

    const { useCases } = await setup();
    expect(await db.selectFrom('board_items').selectAll().execute()).toEqual([]);
    expect(await db.selectFrom('boards').selectAll().execute()).toEqual([]);
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const snapshot = await useCases.projects.getBoardSnapshot(project.id);
    expect(snapshot.board.projectId).toBe(project.id);
  });
});

describe('use cases', () => {
  it('opens a project once per real path and keeps board items valid', async () => {
    const { useCases } = await setup();
    const first = await useCases.projects.openProject({ id: newProjectId(), path: '~/proj' });
    const again = await useCases.projects.openProject({
      id: newProjectId(),
      path: join(home, 'proj-link'),
    });
    expect(first.created).toBe(true);
    expect(again).toMatchObject({
      created: false,
      project: { id: first.project.id, tabIndex: 0 },
    });
    const second = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/other',
    });
    expect(second.project.tabIndex).toBe(1);

    const { board } = await useCases.projects.getBoardSnapshot(first.project.id);
    const id = newItemId();
    const created = await useCases.items.createItem(board.id, { id, kind: 'note', x: 5, y: 5 });
    expect(created.item).toMatchObject({ width: 192, z: 1, data: { text: '', color: 'yellow' } });
    expect(
      (await useCases.items.createItem(board.id, { id, kind: 'note', x: 9, y: 9 })).created,
    ).toBe(false);

    const patched = await useCases.items.updateItem(id, { data: { text: 'hi' }, width: 10 });
    expect(patched).toMatchObject({ width: 96, data: { text: 'hi', color: 'yellow' } });
    await expect(useCases.items.updateItem(id, { data: { color: 'red' } })).rejects.toBeInstanceOf(
      InvalidInputError,
    );

    const { agent } = await useCases.agents.createAgent(first.project.id, {
      agentId: newAgentId(),
    });
    expect(agent).toMatchObject({
      model: 'sonnet',
      effort: 'medium',
      account: 'b',
      status: 'idle',
    });

    await useCases.items.deleteItem(id);
    // A new agent is a chat: no board item.
    const snapshot = await useCases.projects.getBoardSnapshot(first.project.id);
    expect(snapshot.items).toEqual([]);
    expect(snapshot.agents.map((a) => a.id)).toEqual([agent.id]);
    expect(events.map((e) => e.event.type)).toEqual([
      'project.upserted',
      'project.upserted',
      'project.upserted',
      'board.item_upserted',
      'board.item_upserted',
      'agent.upserted',
      'board.item_deleted',
    ]);
  });

  it('moves a tab and renumbers the others, any number of times', async () => {
    const { useCases } = await setup();
    const { projects } = useCases;
    const ids = [];
    for (const name of ['a', 'b', 'c']) {
      mkdirSync(join(home, name));
      const input = { id: newProjectId(), path: join(home, name) };
      ids.push((await projects.openProject(input)).project.id);
    }
    const [a, b, c] = ids as [ProjectId, ProjectId, ProjectId];

    await projects.updateProject(c, { tabIndex: 0 });
    await projects.updateProject(c, { tabIndex: 0 });

    const order = openTabs(await projects.listProjects()).map((w) => [w.id, w.tabIndex]);
    expect(order).toEqual([
      [c, 0],
      [a, 1],
      [b, 2],
    ]);
  });

  it('spawns agents in a snapped row right of the parent, opening other folders', async () => {
    const { useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const parent = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
      model: 'opus',
    });
    events.length = 0;
    const spawned = await useCases.spawnAgents(parent.agent.id, [
      { title: 'One' },
      { title: 'Two' },
      { title: 'Elsewhere', projectPath: '~/other' },
    ]);
    const [one, two, elsewhere] = spawned;
    expect(one).toMatchObject({ title: 'One', model: 'opus', parentAgentId: parent.agent.id });
    expect(two?.projectId).toBe(project.id);
    expect(elsewhere?.projectId).not.toBe(project.id);
    // Agents open as chats, without a board item.
    expect(events.some((e) => e.event.type === 'board.item_upserted')).toBe(false);
    const { items } = await useCases.projects.getBoardSnapshot(project.id);
    expect(items).toEqual([]);
    // A browser that never streamed the new project hears of it through its own event.
    const opened = events.filter((e) => e.event.type === 'project.upserted');
    expect(opened.map((e) => e.projectId)).toEqual([elsewhere?.projectId]);
    const event = opened[0]?.event;
    expect(event?.type === 'project.upserted' && event.project.path).toBe(join(home, 'other'));
    const projects = await useCases.projects.listProjects();
    expect(projects.map((w) => w.path).sort()).toEqual([join(home, 'other'), join(home, 'proj')]);
  });

  it('applies find-and-replace edits to a note on top of the current text', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
    });
    const board = makeBoardOperations(deps, { quietMs: 0, sleep: () => Promise.resolve() });
    const note = await board.create(agent.id, {
      kind: 'note',
      data: { text: 'a one\nb two\nb three' },
    });
    const text = async (): Promise<unknown> =>
      ((await board.read(agent.id, note.itemId)).content as { text: string }).text;

    const first = await board.update(agent.id, note.itemId, {
      version: note.version,
      edits: [{ old: 'a one', new: 'a 1' }],
    });
    expect(first.textLength).toBe('a 1\nb two\nb three'.length);

    // Ambiguous and missing `old` write nothing and name the edit and the current version.
    const before = (await board.read(agent.id, note.itemId)).version;
    await expect(
      board.update(agent.id, note.itemId, {
        edits: [
          { old: 'a 1', new: 'x' },
          { old: 'b', new: 'y' },
        ],
      }),
    ).rejects.toThrow(`Edit 2: old text occurs 2 times`);
    await expect(
      board.update(agent.id, note.itemId, { edits: [{ old: 'zzz', new: 'y' }] }),
    ).rejects.toThrow(`Edit 1: old text not found. Current version: ${before}`);
    expect(await text()).toBe('a 1\nb two\nb three');

    // A user edit lands after the agent's version; the edits still apply on top of it.
    await useCases.items.updateItem(note.itemId, { data: { text: 'user\nb two\nb three' } });
    await board.update(agent.id, note.itemId, {
      version: first.version,
      edits: [{ old: 'two', new: '2' }],
    });
    expect(await text()).toBe('user\nb 2\nb three');

    // Moving or raising the note keeps the version; a text change does not.
    const read = await board.read(agent.id, note.itemId);
    await useCases.items.updateItem(note.itemId, { x: 40, width: 300, z: 99 });
    expect((await board.read(agent.id, note.itemId)).version).toBe(read.version);
    await board.update(agent.id, note.itemId, {
      version: read.version,
      data: { text: 'user\nb 2\nb three!' },
    });
    await expect(
      board.update(agent.id, note.itemId, { version: read.version, data: { text: 'x' } }),
    ).rejects.toBeInstanceOf(StaleVersionError);
    await board.update(agent.id, note.itemId, {
      edits: [{ old: '!', new: '' }],
    });
    await board.update(agent.id, note.itemId, {
      edits: [{ old: 'b ', new: 'c ', all: true }],
    });
    expect(await text()).toBe('user\nc 2\nc three');
  });

  it('reopens the Notes to-do when a chat adds a card to it closed', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const { agent } = await useCases.agents.createAgent(project.id, { agentId: newAgentId() });
    const board = makeBoardOperations(deps, { quietMs: 0, sleep: () => Promise.resolve() });
    await board.create(agent.id, { kind: 'note', data: { text: 'one' } });
    await useCases.tasks.closeTask(
      notesTaskId(project.id),
      { outcome: 'done', summary: '', evidence: [] },
      'owner',
    );
    expect((await useCases.tasks.getTask(notesTaskId(project.id))).task.lifecycle).toBe('done');

    events.length = 0;
    await board.create(agent.id, { kind: 'note', data: { text: 'two' } });
    expect((await useCases.tasks.getTask(notesTaskId(project.id))).task.lifecycle).toBe('open');
    expect(events.map((e) => e.event.type)).toContain('task.upserted');
  });

  it('lets an agent keep a note without overwriting newer edits', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
    });
    let duringWait: () => Promise<unknown> = () => Promise.resolve();
    const board = makeBoardOperations(deps, {
      quietMs: 60_000,
      sleep: async () => {
        await duringWait();
        duringWait = () => Promise.resolve();
      },
    });
    events.length = 0;

    // A chat's note goes on the project's Notes to-do, made for it.
    const note = await board.create(agent.id, { kind: 'note', data: { text: '# Plan\n- a' } });
    const notesTask = await useCases.tasks.getTask(notesTaskId(project.id));
    expect(notesTask.task).toMatchObject({ title: NOTES_TASK_TITLE, lifecycle: 'open' });
    expect(notesTask.cards.map((c) => c.id)).toEqual([note.itemId]);
    expect(events.map((e) => e.event.type)).toEqual([
      'task.upserted',
      'task.event',
      'card.upserted',
    ]);
    events.length = 0;
    const second = await board.create(agent.id, { kind: 'note', data: { text: 'more' } });
    expect((await useCases.tasks.getTask(notesTaskId(project.id))).cards).toHaveLength(2);
    expect(await board.delete(agent.id, second.itemId)).toBe(true);
    events.length = 0;
    const listing = await board.list(agent.id);
    expect(listing.items.map((i) => [i.kind, i.summary])).toEqual([['note', 'Plan (10 chars)']]);

    // The user saves an edit while the agent's update waits for the note to be quiet.
    duringWait = () => useCases.items.updateItem(note.itemId, { data: { text: 'user text' } });
    await expect(
      board.update(agent.id, note.itemId, { version: note.version, data: { text: 'agent' } }),
    ).rejects.toBeInstanceOf(StaleVersionError);

    const current = await board.read(agent.id, note.itemId);
    expect(current.content).toEqual({
      text: 'user text',
      color: 'white',
      source: { agentId: agent.id },
    });
    const updated = await board.update(agent.id, note.itemId, {
      version: current.version,
      data: { text: 'user text\n- b' },
    });
    await expect(
      board.update(agent.id, note.itemId, { version: updated.version, data: { source: null } }),
    ).rejects.toThrow('note data');
    expect((await board.read(agent.id, note.itemId)).content).toMatchObject({
      text: 'user text\n- b',
    });

    await expect(board.read(newAgentId(), note.itemId)).rejects.toThrow('not found');
    expect(await board.delete(agent.id, note.itemId)).toBe(true);
    expect(events.map((e) => e.event.type)).toEqual([
      'card.upserted',
      'card.upserted',
      'board.item_deleted',
    ]);
  });

  it('lists agents by status', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~',
    });
    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
    });
    const base = { createdAt: new Date().toISOString() as Timestamp };
    await deps.repos.agents.updateRuntime(
      agent.id,
      { ...agent, status: 'running' },
      base.createdAt,
    );
    expect((await deps.repos.agents.listByStatus(['running', 'queued'])).map((a) => a.id)).toEqual([
      agent.id,
    ]);
    expect(await deps.repos.agents.listByStatus(['error'])).toEqual([]);
  });

  it('keeps a manual handoff apart from a later one an earlier release wrote', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~',
    });
    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
    });
    const at = (minute: number) =>
      new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString() as Timestamp;
    const handoff = { turnStartedAt: at(1), afterActivityAt: at(0), manual: true };
    await deps.repos.agents.updateRuntime(agent.id, { ...agent, handoff }, at(1));
    const handoffOf = async () => (await useCases.agents.getAgent(agent.id)).handoff;
    expect(await handoffOf()).toEqual(handoff);
    // An earlier release's worker writes only the columns it knows.
    await sql`update agents set handoff_turn_started_at = ${at(5)} where id = ${agent.id}`.execute(
      db,
    );
    expect(await handoffOf()).toMatchObject({ turnStartedAt: at(5), manual: false });
  });

  it('confines folders to home, also through symlinks', async () => {
    const { useCases } = await setup();
    const listing = await useCases.fs.listDirs(undefined);
    expect(listing.parent).toBeNull();
    expect(listing.entries.map((e) => [e.name, e.isGitRepo])).toEqual([
      ['other', false],
      ['proj', true],
      ['proj-link', true],
    ]);
    await expect(useCases.fs.listDirs('~/escape')).rejects.toBeInstanceOf(PathNotAllowedError);
    await expect(useCases.fs.listDirs(outside)).rejects.toBeInstanceOf(PathNotAllowedError);
    expect(await useCases.fs.createDir('~/other', 'new')).toBe(join(home, 'other', 'new'));
    expect(await useCases.fs.createDir('~/other', 'new')).toBe(join(home, 'other', 'new'));
  });

  it('picks up a long chat in a new chat that waits, with a bounded digest, once per id', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~',
    });
    const { agent: from } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
      title: 'Parser rewrite',
      model: 'opus',
      effort: 'high',
      account: 'a',
    });
    let n = 0;
    const id = () => `e${String(++n)}` as EntryId;
    const turn = async (
      ask: string,
      reply: string,
      agentId = from.id,
      pickup: PickupSnapshot | null = null,
      handoff = false,
      isError = false,
    ) => {
      const base = { agentId, createdAt: new Date().toISOString() as Timestamp };
      const entries = { upsert: seedLegacyRow };
      await entries.upsert({
        ...base,
        id: id(),
        kind: 'user_message',
        text: ask,
        source: 'user',
        attachments: [],
        pickup,
        handoff,
        manualHandoff: false,
        midTurn: false,
      });
      await entries.upsert({ ...base, id: id(), kind: 'assistant_text', text: 'Let me look.' });
      await entries.upsert({
        ...base,
        id: id(),
        kind: 'tool_call',
        toolUseId: `t${String(n)}`,
        name: 'Bash',
        input: { command: 'secret-tool-input' },
        parentToolUseId: null,
        subagent: null,
        workflow: null,
        result: { text: 'tool output', isError: false },
      });
      await entries.upsert({ ...base, id: id(), kind: 'assistant_text', text: reply });
      await entries.upsert({
        ...base,
        id: id(),
        kind: 'turn_result',
        durationMs: 1,
        isError,
        stopReason: null,
        error: null,
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: 0,
      });
    };
    await turn('FIRST-REQUEST', 'first reply');
    for (let i = 1; i <= 40; i++) {
      await turn(`ask-${String(i)}-end`, `reply-${String(i)}-end ${'x'.repeat(2_000)}`);
    }

    const input = { agentId: newAgentId() };
    const picked = await useCases.agents.pickUp(from.id, input);
    expect(picked.created).toBe(true);
    expect(picked.pickup).toBeNull();
    expect(picked.agent).toMatchObject({
      title: 'Parser rewrite (cont.)',
      model: 'opus',
      effort: 'high',
      account: 'a',
      parentAgentId: from.id,
      projectId: project.id,
      pendingPickup: { agentId: from.id, itemId: null, title: 'Parser rewrite' },
    });

    const again = await useCases.agents.pickUp(from.id, input);
    expect(again).toMatchObject({ created: false, pickup: null, agent: { id: input.agentId } });
    const upserts = events.filter(
      (e) => e.event.type === 'agent.upserted' && e.event.agent.id === input.agentId,
    );
    expect(upserts).toHaveLength(1);

    // The first message takes the pickup, once.
    const taken = await useCases.agents.takePickup(input.agentId);
    if (!taken) throw new Error('the new chat does not wait on its pickup');
    expect(await useCases.agents.takePickup(input.agentId)).toBeNull();
    expect((await useCases.agents.getAgent(input.agentId)).pendingPickup).toBeNull();
    const { context } = taken.pickup;
    expect(taken.pickup).toMatchObject({ agentId: from.id, itemId: null });
    expect(context).toContain('FIRST-REQUEST');
    expect(context).toContain('ask-40-end');
    expect(context).toContain('reply-40-end');
    expect(context).not.toContain('ask-5-end');
    expect(context).not.toContain('Let me look.');
    expect(context).not.toContain('secret-tool-input');
    expect(context).toContain('all you can read of the old chat');
    expect(context.length).toBeLessThan(30_000);

    // A message that could not be sent gives the pickup back.
    await useCases.agents.restorePickup(input.agentId, taken.stored);
    expect((await useCases.agents.getAgent(input.agentId)).pendingPickup).toMatchObject({
      agentId: from.id,
    });
    await useCases.agents.takePickup(input.agentId);

    // A repeat after the first message went still succeeds.
    const late = await useCases.agents.pickUp(from.id, input);
    expect(late).toMatchObject({ created: false, agent: { id: input.agentId } });

    const pickUpAndContinue = async (fromId = from.id) => {
      const next = { agentId: newAgentId() };
      await useCases.agents.pickUp(fromId, next);
      const result = await useCases.agents.takePickup(next.agentId);
      if (!result) throw new Error('the new chat does not wait on its pickup');
      return result.pickup;
    };

    // Picking up again from the new chat carries the first request along; one huge turn is cut.
    await useCases.agents.updateAgent(input.agentId, { title: 'B </picked_up_chat> x' });
    await turn('carry on', 'y'.repeat(200_000), input.agentId, taken.pickup);
    const chained = await pickUpAndContinue(input.agentId);
    expect(chained.firstRequest).toBe('FIRST-REQUEST');
    expect(chained.context).toContain('earlier chat that the old chat picked up from');
    expect(chained.context).toContain('FIRST-REQUEST');
    expect(chained.context).toContain('carry on');
    expect(chained.context.length).toBeLessThan(30_000);
    expect(chained.context.match(/<\/picked_up_chat/g)).toHaveLength(1);

    // After an automatic handoff turn, a pickup passes its reply on instead of a digest.
    await turn('Write a handoff.', 'HANDOFF-BODY', from.id, null, true);
    const handedOff = await pickUpAndContinue();
    expect(handedOff.context).toContain('HANDOFF-BODY');
    expect(handedOff.context).not.toContain('reply-40-end');
    expect(handedOff.context).not.toContain('Write a handoff.');
    expect(handedOff.firstRequest).toBe('FIRST-REQUEST');

    // A handoff turn that failed is no handoff: the digest goes instead.
    await turn('carry on', 'more work');
    await turn('Write a handoff.', 'BROKEN-HANDOFF', from.id, null, true, true);
    const failed = await pickUpAndContinue();
    expect(failed.context).toContain('Below is a digest');
    expect(failed.context).not.toContain('## Handoff');
    expect(failed.context).toContain('more work');

    // The context is the one stored at pickup, unless the old chat had a turn since: then it is
    // built again.
    const waiting = { agentId: newAgentId() };
    await useCases.agents.pickUp(from.id, waiting);
    await turn('LATER-ASK', 'later reply');
    const unchanged = await useCases.agents.takePickup(waiting.agentId);
    if (!unchanged) throw new Error('the new chat does not wait on its pickup');
    expect(unchanged.pickup.context).not.toContain('LATER-ASK');
    await useCases.agents.restorePickup(waiting.agentId, unchanged.stored);
    const later = new Date(Date.now() + 60_000).toISOString() as Timestamp;
    const old = await useCases.agents.getAgent(from.id);
    await deps.repos.agents.updateRuntime(from.id, { ...old, lastActivityAt: later }, later);
    const moved = await useCases.agents.takePickup(waiting.agentId);
    expect(moved?.pickup.context).toContain('LATER-ASK');

    // A message from an earlier release's client goes at once, with the context.
    const legacy = await useCases.agents.pickUp(from.id, {
      agentId: newAgentId(),
      messageId: newMessageId(),
      text: 'carry on',
    });
    expect(legacy.agent.pendingPickup).toBeNull();
    expect(legacy.pickup?.context).toContain('LATER-ASK');
  });
});

describe('parseAccountTable', () => {
  it('reads the active marker and identities', () => {
    const table = parseAccountTable(
      '  a        /h/.claude-a (logged in as a@x.org)\n* b        /h/.claude-b\n  c   /h/.claude-c (not logged in)\n\nsome footer: text\n',
    );
    expect(Object.fromEntries(table)).toEqual({
      a: { active: false, identity: 'a@x.org', signedIn: true },
      b: { active: true, identity: null, signedIn: null },
      c: { active: false, identity: null, signedIn: false },
    });
  });
});

describe('board items from a later release', () => {
  it('leaves items of an unknown kind out of listings and reports each once', async () => {
    const { deps, useCases } = await setup();
    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const board = await deps.repos.boards.findByProject(project.id);
    if (!board) throw new Error('no board');
    const note = await useCases.items.createItem(board.id, {
      id: newItemId(),
      kind: 'note',
      x: 0,
      y: 0,
    });
    const now = new Date().toISOString();
    const futureId = newItemId();
    await db
      .insertInto('board_items')
      .values({
        id: futureId,
        board_id: board.id,
        kind: 'hologram',
        x: 0,
        y: 0,
        width: 480,
        height: 480,
        z: 5,
        data: '{}',
        created_at: now,
        updated_at: now,
      })
      .execute();
    // An agent window, a kind no longer kept, left by an earlier release.
    const agentWindowId = newItemId();
    await db
      .insertInto('board_items')
      .values({
        id: agentWindowId,
        board_id: board.id,
        kind: 'agent',
        x: 0,
        y: 0,
        width: 480,
        height: 480,
        z: 6,
        data: JSON.stringify({ agentId: newAgentId() }),
        created_at: now,
        updated_at: now,
      })
      .execute();
    const warnings: object[] = [];
    const repos = createRepositories(db, { warn: (details) => warnings.push(details) });
    for (let i = 0; i < 2; i++) {
      const items = await repos.items.listByProject(project.id);
      expect(items.map((item) => item.id)).toEqual([note.item.id]);
    }
    expect(await repos.items.findById(futureId)).toBeUndefined();
    expect(await repos.items.findById(agentWindowId)).toBeUndefined();
    expect(warnings).toEqual([
      expect.objectContaining({ itemId: futureId, kind: 'hologram' }),
      expect.objectContaining({ itemId: agentWindowId, kind: 'agent' }),
    ]);
  });
});
