import { EMPTY_USAGE, newAgentId, newProjectId, newTaskId } from '@modelboard/shared';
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
