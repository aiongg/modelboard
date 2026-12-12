import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  newAgentId,
  newItemId,
  newMessageId,
  newWorkspaceId,
  openTabs,
  cellContentRect,
  rectsOverlap,
} from '@modelboard/shared';
import type {
  Account,
  AgentEntry,
  AgentEntryDraft,
  AgentEntryKind,
  AgentId,
  EntryId,
  PickupSnapshot,
  Timestamp,
  WorkspaceEvent,
  WorkspaceId,
} from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createRepositories,
  InvalidInputError,
  KyselyTransactionRunner,
  makeBoardOperations,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_GITHUB,
  NO_GIT,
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
let events: { workspaceId: string; event: WorkspaceEvent }[];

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
  };
  const deps = {
    repos,
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    clock: systemClock,
    events: {
      publish: (workspaceId: string, event: WorkspaceEvent) => {
        events.push({ workspaceId, event });
      },
    },
    fs,
    accounts: { list: () => Promise.resolve(ACCOUNTS), configDir: () => Promise.resolve('/x') },
    chatSearch: NO_CHAT_SEARCH,
    quota: NO_QUOTA,
    textSearch: NO_TEXT_SEARCH,
    github: NO_GITHUB,
    transcripts,
    git: NO_GIT,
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
  it('migrates a 0001 database with a note, dropping the workspace-less board', async () => {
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
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/proj',
    });
    const snapshot = await useCases.workspaces.getBoardSnapshot(workspace.id);
    expect(snapshot.board.workspaceId).toBe(workspace.id);
  });
});

describe('use cases', () => {
  it('opens a workspace once per real path and keeps board items valid', async () => {
    const { useCases } = await setup();
    const first = await useCases.workspaces.openWorkspace({ id: newWorkspaceId(), path: '~/proj' });
    const again = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: join(home, 'proj-link'),
    });
    expect(first.created).toBe(true);
    expect(again).toMatchObject({
      created: false,
      workspace: { id: first.workspace.id, tabIndex: 0 },
    });
    const second = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/other',
    });
    expect(second.workspace.tabIndex).toBe(1);

    const { board } = await useCases.workspaces.getBoardSnapshot(first.workspace.id);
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

    await useCases.settings.updateSettings({ windowSize: 'small' });
    const { agent, item } = await useCases.agents.createAgent(first.workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 300,
    });
    expect(agent).toMatchObject({
      model: 'sonnet',
      effort: 'medium',
      account: 'b',
      status: 'idle',
    });
    expect(item).toMatchObject({ kind: 'agent', width: 20 * 24, height: 24 * 24, z: 2 });
    await expect(
      useCases.items.updateItem(item.id, { data: { agentId: newAgentId() } }),
    ).rejects.toBeInstanceOf(InvalidInputError);

    await useCases.items.deleteItem(id);
    const snapshot = await useCases.workspaces.getBoardSnapshot(first.workspace.id);
    expect(snapshot.items.map((i) => i.kind)).toEqual(['agent']);
    expect(snapshot.agents.map((a) => a.id)).toEqual([agent.id]);
    expect(events.map((e) => e.event.type)).toEqual([
      'workspace.upserted',
      'workspace.upserted',
      'workspace.upserted',
      'board.item_upserted',
      'board.item_upserted',
      'agent.upserted',
      'board.item_upserted',
      'board.item_deleted',
    ]);
  });

  it('moves a tab and renumbers the others, any number of times', async () => {
    const { useCases } = await setup();
    const { workspaces } = useCases;
    const ids = [];
    for (const name of ['a', 'b', 'c']) {
      mkdirSync(join(home, name));
      const input = { id: newWorkspaceId(), path: join(home, name) };
      ids.push((await workspaces.openWorkspace(input)).workspace.id);
    }
    const [a, b, c] = ids as [WorkspaceId, WorkspaceId, WorkspaceId];

    await workspaces.updateWorkspace(c, { tabIndex: 0 });
    await workspaces.updateWorkspace(c, { tabIndex: 0 });

    const order = openTabs(await workspaces.listWorkspaces()).map((w) => [w.id, w.tabIndex]);
    expect(order).toEqual([
      [c, 0],
      [a, 1],
      [b, 2],
    ]);
  });

  it('spawns agents by splitting the parent slot, opening other folders', async () => {
    const { useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/proj',
    });
    const parent = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
      model: 'opus',
    });
    events.length = 0;
    const spawned = await useCases.spawnAgents(parent.agent.id, [
      { title: 'One' },
      { title: 'Two' },
      { title: 'Elsewhere', workspacePath: '~/other' },
    ]);
    const [one, two, elsewhere] = spawned;
    // The parent's slot is split: the parent keeps the top half, the first agent takes the bottom.
    expect(one?.item).toMatchObject({ x: 0, y: 390, width: 576, height: 378 });
    const resized = events.find(
      (e) => e.event.type === 'board.item_upserted' && e.event.item.id === parent.item.id,
    );
    expect(resized?.event).toMatchObject({ item: { x: 0, y: 0, width: 576, height: 378 } });
    // The slot is too small to split again, so the second goes to the next empty cell.
    expect(two?.item.x).toBeGreaterThanOrEqual(1920);
    expect(two && one && rectsOverlap(one.item, two.item)).toBe(false);
    expect(one?.agent).toMatchObject({ model: 'opus', parentAgentId: parent.agent.id });
    expect(elsewhere?.agent.workspaceId).not.toBe(workspace.id);
    // A browser that never streamed the new workspace hears of it through its own event.
    const opened = events.filter((e) => e.event.type === 'workspace.upserted');
    expect(opened.map((e) => e.workspaceId)).toEqual([elsewhere?.agent.workspaceId]);
    const event = opened[0]?.event;
    expect(event?.type === 'workspace.upserted' && event.workspace.path).toBe(join(home, 'other'));
    const workspaces = await useCases.workspaces.listWorkspaces();
    expect(workspaces.map((w) => w.path).sort()).toEqual([join(home, 'other'), join(home, 'proj')]);
  });

  it('splits the parent slot for two sub-agents and shrinks the parent', async () => {
    const { useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/proj',
    });
    const parent = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    const full = cellContentRect({ col: 0, row: 0 });
    await useCases.items.updateItem(parent.item.id, full);

    events.length = 0;
    const spawned = await useCases.spawnAgents(parent.agent.id, [{ title: 'A' }, { title: 'B' }]);
    const [a, b] = spawned.map((s) => s.item);
    const shrunk = events
      .map((e) => e.event)
      .find((e) => e.type === 'board.item_upserted' && e.item.id === parent.item.id);
    expect(shrunk?.type === 'board.item_upserted' && shrunk.item.width).toBeLessThan(full.width);
    const { items } = await useCases.workspaces.getBoardSnapshot(workspace.id);
    expect(items).toHaveLength(3);
    for (const [i, x] of items.entries()) {
      for (const y of items.slice(i + 1)) expect(rectsOverlap(x, y)).toBe(false);
    }
    expect(a && b && a.z).toBeGreaterThan(parent.item.z);
  });

  it('applies find-and-replace edits to a note on top of the current text', async () => {
    const { deps, useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/proj',
    });
    const { agent } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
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

  it('lets an agent keep a note next to its window without overwriting newer edits', async () => {
    const { deps, useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/proj',
    });
    const { agent } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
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

    const note = await board.create(agent.id, { kind: 'note', data: { text: '# Plan\n- a' } });
    expect(note.rect).toEqual({ x: 0, y: 390, width: 576, height: 378 });
    const listing = await board.list(agent.id);
    expect(listing.items.map((i) => [i.kind, i.summary, i.self])).toEqual([
      ['agent', 'New agent (idle)', true],
      ['note', 'Plan (10 chars)', undefined],
    ]);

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
      rect: { x: 600 },
    });
    expect(updated.rect.x).toBe(600);
    await expect(
      board.update(agent.id, note.itemId, { version: updated.version, data: { source: null } }),
    ).rejects.toThrow('note data');
    expect((await board.read(agent.id, note.itemId)).content).toMatchObject({
      text: 'user text\n- b',
    });

    const window = listing.items.find((i) => i.self)?.itemId;
    if (!window) throw new Error('no window');
    expect(await board.read(agent.id, window)).toMatchObject({
      content: { agentId: agent.id, title: 'New agent', status: 'idle', lastReply: null },
    });
    await expect(board.delete(agent.id, window)).rejects.toBeInstanceOf(InvalidInputError);
    await expect(board.read(newAgentId(), note.itemId)).rejects.toThrow('not found');
    expect(await board.delete(agent.id, note.itemId)).toBe(true);
    expect(events.map((e) => e.event.type)).toEqual([
      'board.item_upserted',
      'board.item_upserted',
      'board.item_upserted',
      'board.item_upserted',
      'board.item_deleted',
    ]);
  });

  it('lists agents by status', async () => {
    const { deps, useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~',
    });
    const { agent } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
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
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~',
    });
    const { agent } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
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

  it('reads an agent window through the transcript reader', async () => {
    const { deps, useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~',
    });
    const { agent, item } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    const base = { agentId: agent.id, createdAt: new Date().toISOString() as Timestamp };
    const entries: AgentEntry[] = [
      { ...base, id: 'f1' as EntryId, seq: 1, kind: 'assistant_text', text: 'First reply' },
      { ...base, id: 'f2' as EntryId, seq: 2, kind: 'assistant_text', text: 'Last reply' },
    ];
    const asked: unknown[][] = [];
    const transcripts: TranscriptReader = {
      listFirst: () => Promise.resolve([]),
      listRecent: (id, limit, kinds) => {
        asked.push([id, limit, kinds]);
        return Promise.resolve(
          entries.filter((e) => kinds?.includes(e.kind) ?? true).slice(-limit),
        );
      },
    };
    const board = makeBoardOperations({ ...deps, transcripts });
    const read = await board.read(agent.id, item.id, 'transcript');
    expect(read.content).toMatchObject({
      lastReply: 'Last reply',
      transcript: [{ kind: 'assistant_text', text: 'First reply' }, { text: 'Last reply' }],
    });
    expect(asked[0]).toEqual([agent.id, 1, ['assistant_text']]);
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

  it('picks up a long chat in a new window that waits, with a bounded digest, once per id', async () => {
    const { deps, useCases } = await setup();
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~',
    });
    const { agent: from, item: fromItem } = await useCases.agents.createAgent(workspace.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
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

    const input = { agentId: newAgentId(), itemId: newItemId(), x: 1000, y: 0 };
    const picked = await useCases.agents.pickUp(from.id, input);
    expect(picked.created).toBe(true);
    expect(picked.pickup).toBeNull();
    expect(picked.agent).toMatchObject({
      title: 'Parser rewrite (cont.)',
      model: 'opus',
      effort: 'high',
      account: 'a',
      parentAgentId: from.id,
      workspaceId: workspace.id,
      pendingPickup: { agentId: from.id, itemId: fromItem.id, title: 'Parser rewrite' },
    });
    expect(picked.item).toMatchObject({ kind: 'agent', x: 1000, data: { agentId: input.agentId } });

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
    expect(taken.pickup).toMatchObject({ agentId: from.id, itemId: fromItem.id });
    expect(context).toContain('FIRST-REQUEST');
    expect(context).toContain('ask-40-end');
    expect(context).toContain('reply-40-end');
    expect(context).not.toContain('ask-5-end');
    expect(context).not.toContain('Let me look.');
    expect(context).not.toContain('secret-tool-input');
    expect(context).toContain(`itemId "${fromItem.id}"`);
    expect(context.length).toBeLessThan(30_000);

    // A message that could not be sent gives the pickup back.
    await useCases.agents.restorePickup(input.agentId, taken.stored);
    expect((await useCases.agents.getAgent(input.agentId)).pendingPickup).toMatchObject({
      agentId: from.id,
    });
    await useCases.agents.takePickup(input.agentId);

    // A repeat after the new window was closed elsewhere still succeeds.
    await useCases.items.deleteItem(input.itemId);
    const late = await useCases.agents.pickUp(from.id, input);
    expect(late).toMatchObject({ created: false, item: null, agent: { id: input.agentId } });

    const pickUpAndContinue = async (fromId = from.id) => {
      const next = { agentId: newAgentId(), itemId: newItemId(), x: 0, y: 0 };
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
    expect(handedOff.context).toContain(`itemId "${fromItem.id}"`);
    expect(handedOff.firstRequest).toBe('FIRST-REQUEST');

    // A handoff turn that failed is no handoff: the digest goes instead.
    await turn('carry on', 'more work');
    await turn('Write a handoff.', 'BROKEN-HANDOFF', from.id, null, true, true);
    const failed = await pickUpAndContinue();
    expect(failed.context).toContain('Below is a digest');
    expect(failed.context).not.toContain('## Handoff');
    expect(failed.context).toContain('more work');

    // The context is the one stored at pickup, unless the old chat had a turn since or its window
    // changed: then it is built again.
    const waiting = { agentId: newAgentId(), itemId: newItemId(), x: 0, y: 0 };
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
    await useCases.agents.restorePickup(waiting.agentId, unchanged.stored);
    await useCases.items.deleteItem(fromItem.id);
    const closed = (await useCases.agents.takePickup(waiting.agentId))?.pickup;
    expect(closed?.itemId).toBeNull();
    expect(closed?.context).toContain('no window on the board now');

    // A message from an earlier release's client goes at once, with the context.
    const legacy = await useCases.agents.pickUp(from.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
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
    const { workspace } = await useCases.workspaces.openWorkspace({
      id: newWorkspaceId(),
      path: '~/proj',
    });
    const board = await deps.repos.boards.findByWorkspace(workspace.id);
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
        agent_id: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    const warnings: object[] = [];
    const repos = createRepositories(db, { warn: (details) => warnings.push(details) });
    for (let i = 0; i < 2; i++) {
      const items = await repos.items.listByWorkspace(workspace.id);
      expect(items.map((item) => item.id)).toEqual([note.item.id]);
    }
    expect(await repos.items.findById(futureId)).toBeUndefined();
    expect(warnings).toEqual([expect.objectContaining({ itemId: futureId, kind: 'hologram' })]);
  });
});
