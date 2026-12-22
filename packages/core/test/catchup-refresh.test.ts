import { AgentEntry, EMPTY_USAGE, newAgentId, newProjectId, newTaskId } from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  EntryId,
  ProjectEvent,
  ProjectId,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeCatchupRefresh, makeUseCases } from '../src/index.ts';
import type { CatchupRefresh, Summarizer, TranscriptReader, UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let database: TestDatabase;
let t: TestUseCases;
let useCases: UseCases;
let published: ProjectEvent[];
let projectId: ProjectId;
/** Each agent's transcript, as the fake reader serves it. */
let transcripts: Map<AgentId, AgentEntry[]>;
/** Sub-agent runs' entries by tool call id. */
let steps: Map<string, AgentEntry[]>;
let prompts: string[];
/** Set to hold the model's answer until the test releases it. */
let hold: Promise<void> | null;
let refresher: CatchupRefresh;

const base = Date.now() - 60 * 60_000;
/** A time `minutes` after the start of the test's transcript. */
const at = (minutes: number): Timestamp =>
  new Date(base + minutes * 60_000).toISOString() as Timestamp;

let seq = 0;
/** An entry's own fields, by kind. */
type EntryFields = AgentEntry extends infer E
  ? E extends AgentEntry
    ? Omit<E, 'id' | 'agentId' | 'seq' | 'createdAt'>
    : never
  : never;

const entry = (agentId: AgentId, minutes: number, fields: EntryFields): AgentEntry => {
  seq++;
  return AgentEntry.parse({
    id: `e${String(seq)}` as EntryId,
    agentId,
    seq,
    createdAt: at(minutes),
    ...fields,
  });
};

const owner = (agentId: AgentId, minutes: number, text: string): AgentEntry =>
  entry(agentId, minutes, {
    kind: 'user_message',
    text,
    source: 'user',
    attachments: [],
    pickup: null,
    handoff: false,
    manualHandoff: false,
    midTurn: false,
  });

const reply = (agentId: AgentId, minutes: number, text: string): AgentEntry =>
  entry(agentId, minutes, { kind: 'assistant_text', text });

const call = (
  agentId: AgentId,
  minutes: number,
  name: string,
  input: unknown,
  result: string,
  subagent: Extract<AgentEntry, { kind: 'tool_call' }>['subagent'] = null,
): AgentEntry =>
  entry(agentId, minutes, {
    kind: 'tool_call',
    toolUseId: `tool-${String(seq + 1)}`,
    name,
    input,
    parentToolUseId: null,
    result: { text: result, isError: false },
    subagent,
    workflow: null,
  });

const turnEnd = (agentId: AgentId, minutes: number): AgentEntry =>
  entry(agentId, minutes, {
    kind: 'turn_result',
    durationMs: 1,
    isError: false,
    stopReason: null,
    error: null,
    usage: EMPTY_USAGE,
    costUsd: 0,
  });

const reader: TranscriptReader = {
  listFirst: (agentId, limit, kinds) =>
    Promise.resolve(
      (transcripts.get(agentId) ?? [])
        .filter((e) => kinds === undefined || kinds.includes(e.kind))
        .slice(0, limit),
    ),
  listRecent: () => Promise.reject(new Error('not used')),
  stepEntries: (_agentId, toolUseId) => Promise.resolve(steps.get(toolUseId) ?? []),
  findEntry: () => Promise.reject(new Error('not used')),
};

const summarizer: Summarizer = {
  summarize: async ({ prompt }) => {
    prompts.push(prompt);
    await hold;
    return { ok: true, text: `Catch-up ${String(prompts.length)}`, model: 'fake' };
  },
};

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  published = [];
  transcripts = new Map();
  steps = new Map();
  prompts = [];
  hold = null;
  const deps = {
    ...t.deps,
    events: { publish: (_p: ProjectId, e: ProjectEvent) => published.push(e) },
  };
  useCases = makeUseCases(deps);
  refresher = makeCatchupRefresh({ ...deps, transcripts: reader, summarizer });
  ({
    project: { id: projectId },
  } = await useCases.projects.openProject({ id: newProjectId(), path: `${t.home}/proj` }));
});

afterEach(async () => {
  await refresher.idle();
  t.cleanup();
  await database.close();
});

const newTask = async (): Promise<TaskId> =>
  (await useCases.tasks.createTask(projectId, { id: newTaskId(), title: 'Catch me up' }, 'owner'))
    .task.id;

const chat = async (taskId: TaskId, entries: (id: AgentId) => AgentEntry[]): Promise<AgentId> => {
  const now = new Date().toISOString() as Timestamp;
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
    claudeSessionId: null,
    status: 'idle',
    turnStartedAt: null,
    backgroundJobs: 0,
    backgroundTasks: [],
    waitingPrompts: 0,
    lastActivityAt: null,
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
  };
  await t.deps.repos.agents.insert(agent);
  transcripts.set(agent.id, entries(agent.id));
  return agent.id;
};

/** Refreshes and waits for the model's text to be saved. */
const refreshed = async (taskId: TaskId) => {
  const response = await refresher.refresh(taskId);
  await refresher.idle();
  return response;
};

describe('catch-up refresh', () => {
  it('writes the text from the chat material and stores how far it read', async () => {
    const taskId = await newTask();
    const agentId = await chat(taskId, (id) => [
      owner(id, 0, '# MD-1 Catch me up\n\nThe task packet'),
      reply(id, 1, 'Starting'),
      turnEnd(id, 2),
      owner(id, 3, 'Please use the blue one'),
      reply(id, 4, 'Using the blue one'),
      call(id, 5, 'Bash', { command: 'ls hidden-command' }, 'hidden-output'),
      call(id, 6, 'mcp__modelboard__report', { state: 'Blue is in' }, 'ok'),
      call(id, 7, 'mcp__modelboard__card_create', { kind: 'mockup', data: { html: '<p>' } }, 'ok'),
      call(id, 8, 'Agent', { description: 'Look', subagent_type: 'Explore' }, 'Found the files', {
        agentType: 'Explore',
        description: 'Look',
        model: null,
        status: 'done',
        startedAt: at(8),
        endedAt: at(9),
        toolCount: 3,
        tokens: null,
      }),
      call(id, 10, 'Agent', { description: 'Build', run_in_background: true }, 'Launched'),
      turnEnd(id, 20),
    ]);
    const background = transcripts.get(agentId)?.[9];
    if (background?.kind !== 'tool_call') throw new Error('no background call');
    steps.set(background.toolUseId, [
      reply(agentId, 11, 'Working on it'),
      call(agentId, 12, 'Bash', {}, 'inner-output'),
      reply(agentId, 15, 'Built it, all green'),
    ]);

    const response = await refreshed(taskId);
    expect(response.status).toBe('started');
    expect(response.catchup?.refreshStartedAt).not.toBeNull();
    const [prompt] = prompts;
    expect(prompt).toContain('[harness: session start]');
    expect(prompt).toContain('OWNER: Please use the blue one');
    expect(prompt).toContain('AGENT: Using the blue one');
    expect(prompt).toContain('AGENT [report]: {"state":"Blue is in"}');
    expect(prompt).toContain('Found the files');
    expect(prompt).toContain('Built it, all green');
    for (const absent of ['hidden-command', 'hidden-output', '<p>', 'inner-output', 'Launched']) {
      expect(prompt).not.toContain(absent);
    }
    const stored = await t.deps.repos.taskCatchups.find(taskId);
    expect(stored).toMatchObject({
      text: 'Catch-up 1',
      updatedBy: 'system',
      refreshStartedAt: null,
      refreshError: null,
    });
    expect(stored?.covers.chats[agentId]).toBe(at(20));
    expect(published.at(-1)).toMatchObject({
      type: 'task.catchup',
      catchup: { text: 'Catch-up 1' },
    });

    // Nothing happened since: no model call.
    expect((await refreshed(taskId)).status).toBe('nothing_new');
    expect(prompts).toHaveLength(1);

    // Only what came after the cursor is read again.
    transcripts.get(agentId)?.push(owner(agentId, 30, 'Now make it red'), turnEnd(agentId, 31));
    expect((await refreshed(taskId)).status).toBe('started');
    expect(prompts[1]).toContain('OWNER: Now make it red');
    expect(prompts[1]).toContain('Catch-up 1');
    expect(prompts[1]).not.toContain('blue one');
    expect(prompts[1]).not.toContain('Built it');
  });

  it('reads a running turn but keeps the cursor before it', async () => {
    const taskId = await newTask();
    const agentId = await chat(taskId, (id) => [
      owner(id, 0, 'First question'),
      reply(id, 1, 'First answer'),
      turnEnd(id, 2),
      owner(id, 3, 'Second question'),
      reply(id, 4, 'Half an answer'),
    ]);
    await refreshed(taskId);
    expect(prompts[0]).toContain('Half an answer');
    expect((await t.deps.repos.taskCatchups.find(taskId))?.covers.chats[agentId]).toBe(at(2));

    transcripts.get(agentId)?.push(reply(agentId, 5, 'The rest'), turnEnd(agentId, 6));
    await refreshed(taskId);
    expect(prompts[1]).toContain('Second question');
    expect(prompts[1]).toContain('The rest');
    expect(prompts[1]).not.toContain('First answer');
    expect((await t.deps.repos.taskCatchups.find(taskId))?.covers.chats[agentId]).toBe(at(6));
  });

  it('runs once for requests at the same time and keeps a write made meanwhile', async () => {
    const taskId = await newTask();
    const agentId = await chat(taskId, (id) => [owner(id, 0, 'Go'), turnEnd(id, 1)]);
    let release = (): void => undefined;
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const [first, second] = await Promise.all([
      refresher.refresh(taskId),
      refresher.refresh(taskId),
    ]);
    expect([first.status, second.status].sort()).toEqual(['running', 'started']);
    expect((await refresher.refresh(taskId)).status).toBe('running');

    await useCases.tasks.writeCatchup(taskId, 'Written by the agent', agentId);
    release();
    await refresher.idle();
    expect(prompts).toHaveLength(1);
    const stored = await t.deps.repos.taskCatchups.find(taskId);
    expect(stored).toMatchObject({ text: 'Written by the agent', refreshStartedAt: null });
    expect(stored?.covers).toEqual({ chats: {}, until: null, subtasks: {} });
  });
  it('reads a sub-task again only when what it says changed', async () => {
    const taskId = await newTask();
    await chat(taskId, (id) => [owner(id, 0, 'Go'), turnEnd(id, 1)]);
    const { task: child } = await useCases.tasks.createTask(
      projectId,
      { id: newTaskId(), title: 'Child', parentId: taskId },
      'owner',
    );
    await refreshed(taskId);
    expect(prompts[0]).toContain('Child');

    // The owner opening it moves its update time and nothing else.
    await useCases.tasks.markSeen(child.id);
    expect((await refreshed(taskId)).status).toBe('nothing_new');

    await useCases.tasks.updateTask(child.id, { state: 'Half way there' }, 'owner');
    expect((await refreshed(taskId)).status).toBe('started');
    expect(prompts[1]).toContain('Half way there');
  });
});
