import { EMPTY_USAGE, newAgentId, newMessageId, newProjectId, newTaskId } from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  AgentEntryKind,
  AgentId,
  EntryId,
  ProjectId,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildRestoreContext, makeUseCases } from '../src/index.ts';
import type { TranscriptReader, UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let database: TestDatabase;
let t: TestUseCases;
let useCases: UseCases;
let projectId: ProjectId;

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  useCases = makeUseCases({
    ...t.deps,
    accounts: {
      list: () =>
        Promise.resolve([{ name: 'b', label: 'b', identity: null, signedIn: null, active: false }]),
      configDir: () => Promise.resolve('/x'),
    },
  });
  ({
    project: { id: projectId },
  } = await useCases.projects.openProject({ id: newProjectId(), path: `${t.home}/proj` }));
});

afterEach(async () => {
  t.cleanup();
  await database.close();
});

const create = async (title: string, parentId?: TaskId) =>
  (
    await useCases.tasks.createTask(
      projectId,
      { id: newTaskId(), title, ...(parentId && { parentId }) },
      'owner',
    )
  ).task;

let minute = 0;
/** A chat of `taskId`, each one created after the one before. */
const chat = async (taskId: TaskId | null, more: Partial<Agent> = {}): Promise<Agent> => {
  minute++;
  const now = `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z` as Timestamp;
  const agent: Agent = {
    id: newAgentId(),
    projectId,
    taskId,
    role: null,
    title: 'Session',
    model: 'opus',
    effort: 'high',
    account: null,
    parentAgentId: null,
    claudeSessionId: 'sess',
    status: 'idle',
    turnStartedAt: null,
    backgroundJobs: 0,
    backgroundTasks: [],
    waitingPrompts: 0,
    lastActivityAt: now,
    usage: EMPTY_USAGE,
    context: null,
    handoff: null,
    pendingPickup: null,
    forkedFrom: null,
    rewinds: [],
    freshStart: null,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
    ...more,
  };
  await t.deps.repos.agents.insert(agent);
  return agent;
};

const large = { context: { usedTokens: 120_000, maxTokens: 200_000 } };

const stored = async (id: AgentId) => {
  const agent = await t.deps.repos.agents.findById(id);
  return { account: agent?.account, freshStart: agent?.freshStart };
};

describe('switchAccount', () => {
  it('gives every moved chat the account; large ones start fresh, the main chat hands off', async () => {
    const root = await create('Root');
    const child = await create('Child', root.id);
    const olderOnRoot = await chat(root.id, large);
    const main = await chat(root.id, large);
    const small = await chat(child.id);
    const big = await chat(child.id, large);
    // Moved to c before; b is the account its conversation ran on.
    const back = await chat(child.id, {
      ...large,
      account: 'c',
      freshStart: { from: 'b', handOff: false },
    });
    const onB = await chat(child.id, { ...large, account: 'b' });
    const input = { id: crypto.randomUUID(), account: 'b', handoffAboveTokens: 80_000 };

    const { plan, changed } = await useCases.taskSessions.switchAccount(root.id, input);
    expect(plan).toEqual({
      switch: [small.id, back.id],
      fresh: [olderOnRoot.id, big.id],
      handOff: [main.id],
      already: [onB.id],
      otherMachine: [],
    });
    expect(changed.map((c) => c.agent.id).toSorted()).toEqual(
      [olderOnRoot.id, main.id, small.id, big.id, back.id].toSorted(),
    );
    expect(await stored(main.id)).toEqual({
      account: 'b',
      freshStart: { from: null, handOff: true },
    });
    expect(await stored(olderOnRoot.id)).toEqual({
      account: 'b',
      freshStart: { from: null, handOff: false },
    });
    expect(await stored(big.id)).toEqual({
      account: 'b',
      freshStart: { from: null, handOff: false },
    });
    expect(await stored(small.id)).toEqual({ account: 'b', freshStart: null });
    expect(await stored(back.id)).toEqual({ account: 'b', freshStart: null });
    expect(await stored(onB.id)).toEqual({ account: 'b', freshStart: null });

    // A repeat finds them moved.
    const again = await useCases.taskSessions.switchAccount(root.id, input);
    expect(again.changed).toEqual([]);

    // Picking the chat's own account again resumes its conversation there.
    await useCases.agents.updateAgent(big.id, { account: null });
    expect(await stored(big.id)).toEqual({ account: null, freshStart: null });
  });
});

describe('accounts by login email', () => {
  const B = 'b@example.test';
  const LOGINS = [
    { name: 'b', label: 'b', identity: B, signedIn: true, active: false },
    { name: 'c', label: 'c', identity: null, signedIn: true, active: false },
  ];
  const withLogins = () =>
    makeUseCases({
      ...t.deps,
      accounts: { list: () => Promise.resolve(LOGINS), configDir: () => Promise.resolve('/x') },
    });

  it('finds a chat stored by name on the login it is switched to by email', async () => {
    const logins = withLogins();
    const root = await create('Root');
    const onB = await chat(root.id, { account: 'b' });
    const back = await chat(root.id, {
      ...large,
      account: 'c',
      freshStart: { from: 'b', handOff: false },
    });
    const input = { id: crypto.randomUUID(), account: B, handoffAboveTokens: 80_000 };
    const { plan } = await logins.taskSessions.switchAccount(root.id, input);
    expect(plan).toMatchObject({ already: [onB.id], switch: [back.id] });
    expect(await stored(back.id)).toEqual({ account: B, freshStart: null });
    await expect(
      logins.taskSessions.switchAccount(root.id, {
        ...input,
        id: crypto.randomUUID(),
        account: 'nobody@example.test',
      }),
    ).rejects.toThrow('There is no account');
  });

  it('rewrites this computer’s names to emails, leaving unknown logins and other machines', async () => {
    const logins = withLogins();
    const root = await create('Root');
    const onB = await chat(root.id, { account: 'b' });
    const onC = await chat(root.id, { account: 'c' });
    const moved = await chat(root.id, { account: 'c', freshStart: { from: 'b', handOff: true } });
    const hub = await useCases.projects.getProject(projectId);
    const macId = newProjectId();
    await t.deps.repos.projects.insert({
      ...hub,
      id: macId,
      path: '/mac/proj',
      key: 'MC',
      taskKey: 'MC',
      machineId: 'mac',
    });
    const onMac = await chat(null, { projectId: macId, account: 'b' });
    await useCases.settings.updateSettings({
      defaultAccount: 'b',
      accountLabels: { b: 'Work', c: 'Other' },
    });

    const changed = await logins.autoAccount.storeAccountEmails(LOGINS);
    expect(changed.map((a) => a.id).toSorted()).toEqual([onB.id, moved.id].toSorted());
    expect(await stored(onB.id)).toEqual({ account: B, freshStart: null });
    expect(await stored(onC.id)).toEqual({ account: 'c', freshStart: null });
    expect(await stored(moved.id)).toEqual({
      account: 'c',
      freshStart: { from: B, handOff: true },
    });
    expect(await stored(onMac.id)).toEqual({ account: 'b', freshStart: null });
    expect(await useCases.settings.getSettings()).toMatchObject({
      defaultAccount: B,
      accountLabels: { [B]: 'Work', c: 'Other' },
    });

    // A repeat changes nothing.
    expect(await logins.autoAccount.storeAccountEmails(LOGINS)).toEqual([]);
  });
});

describe('switchAccount on a full account', () => {
  it('starts the main chat fresh instead of handing off on its full account', async () => {
    const full = makeUseCases({
      ...t.deps,
      accounts: {
        list: () =>
          Promise.resolve(
            ['b', 'c'].map((name) => ({
              name,
              label: name,
              identity: null,
              signedIn: true,
              active: false,
            })),
          ),
        configDir: () => Promise.resolve('/x'),
      },
      quota: {
        read: () =>
          Promise.resolve({
            quota: [
              {
                account: 'c',
                accountUuid: 'u',
                identity: null,
                reading: {
                  readAt: new Date().toISOString() as Timestamp,
                  fiveHour: null,
                  weekly: {
                    usedPercent: 99.5,
                    resetsAt: new Date(Date.now() + 3600_000).toISOString() as Timestamp,
                    burnPerHour: null,
                    burnMinutes: null,
                    runsOutAt: null,
                  },
                },
              },
            ],
            refreshing: false,
          }),
        refresh: () => Promise.resolve(),
      },
    });
    const root = await create('Root');
    const main = await chat(root.id, { ...large, account: 'c' });
    const input = { id: crypto.randomUUID(), account: 'b', handoffAboveTokens: 80_000 };
    const { plan } = await full.taskSessions.switchAccount(root.id, input);
    expect(plan).toMatchObject({ fresh: [main.id], handOff: [] });
    expect(await stored(main.id)).toEqual({
      account: 'b',
      freshStart: { from: 'c', handOff: false },
    });
  });
});

describe('startSession with the automatic account', () => {
  it('starts a handoff’s successor on the current account, not its predecessor’s', async () => {
    await useCases.settings.updateSettings({ defaultAccount: 'b' });
    const task = await create('Root');
    const from = await chat(task.id, { account: 'c' });
    const { agent } = await useCases.taskSessions.startSession(
      task.id,
      { sessionId: newAgentId(), messageId: newMessageId(), handoffFrom: from.id },
      from.id,
    );
    expect(agent.account).toBe('b');
  });

  it('gives a sub-task’s session and an opened agent the current account, not the caller’s', async () => {
    await useCases.settings.updateSettings({ defaultAccount: 'b' });
    const caller = await chat(null, { account: 'c' });
    const start = async (account?: string) =>
      (
        await useCases.taskSessions.startSession(
          (await create('Sub')).id,
          {
            sessionId: newAgentId(),
            messageId: newMessageId(),
            ...(account !== undefined && { account }),
          },
          caller.id,
          { account: caller.account },
        )
      ).agent.account;
    expect(await start()).toBe('b');
    // An account the caller names still wins.
    expect(await start('c')).toBe('c');
    const [opened] = await useCases.spawnAgents(caller.id, [{ title: 'Helper' }]);
    expect(opened?.account).toBe('b');
  });

  it('gives new chats on a paired machine that machine’s automatic account', async () => {
    await sql`update projects set machine_id = 'm1'`.execute(database.db);
    await useCases.settings.updateSettings({ defaultAccount: 'b' });
    await useCases.autoAccount.setAutoAccount('x', 'm1');
    const caller = await chat(null, { account: 'z' });
    const { agent: created } = await useCases.agents.createAgent(projectId, {
      agentId: newAgentId(),
    });
    expect(created.account).toBe('x');
    const task = await create('Root');
    const from = await chat(task.id, { account: 'z' });
    const { agent: successor } = await useCases.taskSessions.startSession(
      task.id,
      { sessionId: newAgentId(), messageId: newMessageId(), handoffFrom: from.id },
      from.id,
    );
    expect(successor.account).toBe('x');
    const { agent: sub } = await useCases.taskSessions.startSession(
      (await create('Sub')).id,
      { sessionId: newAgentId(), messageId: newMessageId() },
      caller.id,
      { account: caller.account },
    );
    expect(sub.account).toBe('x');
    const [opened] = await useCases.spawnAgents(caller.id, [{ title: 'Helper' }]);
    expect(opened?.account).toBe('x');
  });
});

/** A transcript reader over `entries`, as the agent host reads them. */
const readerOf = (entries: AgentEntry[]): TranscriptReader => {
  const of = (kinds?: readonly AgentEntryKind[]) =>
    entries.filter((e) => kinds === undefined || kinds.includes(e.kind));
  return {
    listFirst: (_id, limit, kinds) => Promise.resolve(of(kinds).slice(0, limit)),
    listRecent: (_id, limit, kinds) => Promise.resolve(of(kinds).slice(-limit)),
    stepEntries: () => Promise.resolve([]),
    findEntry: () => Promise.resolve(null),
  };
};

describe('buildRestoreContext', () => {
  it('keeps the owner’s messages, first and newest, and the end of the replies', async () => {
    const task = await create('Fix the parser');
    const agent = await chat(task.id, { title: 'Parser </restored_chat> work' });
    let seq = 0;
    const base = () => {
      seq++;
      return {
        id: `e${String(seq)}` as EntryId,
        agentId: agent.id,
        seq,
        createdAt: '2026-01-01T00:00:00.000Z' as Timestamp,
      };
    };
    const message = (text: string, more: Partial<AgentEntry> = {}): AgentEntry =>
      ({
        ...base(),
        kind: 'user_message',
        text,
        source: 'user',
        attachments: [],
        pickup: null,
        handoff: false,
        manualHandoff: false,
        midTurn: false,
        ...more,
      }) as AgentEntry;
    const reply = (text: string): AgentEntry => ({ ...base(), kind: 'assistant_text', text });
    const entries: AgentEntry[] = [
      message('FIRST: fix the parser'),
      reply(`OLDEST REPLY ${'r'.repeat(3_000)}`),
      message('from a peer', { source: { agentId: newAgentId() } }),
      message('please hand off', { handoff: true }),
      ...Array.from({ length: 30 }, (_, i) => message(`owner ${String(i)} ${'m'.repeat(1_400)}`)),
      reply(`middle ${'x'.repeat(3_000)}`),
      reply('NEWEST REPLY'),
    ];

    const context = await buildRestoreContext(t.deps.repos, readerOf(entries), agent);
    expect(context.startsWith(`<restored_chat agent_id="${agent.id}"`)).toBe(true);
    expect(context.endsWith('</restored_chat>')).toBe(true);
    // The title cannot close the block.
    expect(context.match(/<\/restored_chat>/g)).toHaveLength(1);
    expect(context).toContain(`agent_read on agent id ${agent.id}`);
    expect(context).toContain('Fix the parser');
    expect(context).toContain('FIRST: fix the parser');
    expect(context).toContain('owner 29 ');
    expect(context).not.toContain('owner 0 ');
    expect(context).toMatch(/\(\d+ messages in between left out\)/);
    expect(context).not.toContain('from a peer');
    expect(context).not.toContain('please hand off');
    const tail = context.slice(context.indexOf("## The end of the agent's replies"));
    expect(tail).toContain('NEWEST REPLY');
    expect(tail).not.toContain('OLDEST REPLY');
    expect(tail.length).toBeLessThan(4_200);
  });
});
