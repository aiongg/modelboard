import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardOperations,
  localIoDeps,
  makeUseCases,
  NO_GIT,
  NO_GITHUB,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_TRANSCRIPTS,
  NodeFileSystem,
  runMigrations,
  systemClock,
  type Clock,
  ConflictError,
  STARTS_PER_TREE_PER_HOUR,
} from '@modelboard/core';
import {
  FALLBACK_MODELS,
  newAgentId,
  newProjectId,
  newTaskEventId,
  PEER_HOPS_MAX,
  protocolCallOf,
  toTimestamp,
} from '@modelboard/shared';
import type {
  AgentId,
  AskId,
  EntryId,
  InternalMessageInput,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import { TaskRouter } from '../src/tasks/task-router.ts';
import { PeerRateLimit } from '../src/tools/peer-rate-limit.ts';
import { hostTools } from '../src/tools/index.ts';
import type { HostToolDeps } from '../src/tools/index.ts';
import { startTaskSession } from '../src/tools/task-binding.ts';

let db: ReturnType<typeof createDatabase>['db'];
const roots: string[] = [];

beforeEach(async () => {
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
  await runMigrations({ db, dialect: 'sqlite' });
});

afterEach(async () => {
  await db.destroy();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A host with real use cases over an in-memory database and a fake runtime: messages are recorded. */
const setup = async (clock: Clock = systemClock) => {
  const root = mkdtempSync(join(tmpdir(), 'mb-tasks-'));
  roots.push(root);
  mkdirSync(join(root, 'a'));
  mkdirSync(join(root, 'b'));
  const bus = new HostEventBus();
  const deps = {
    repos: createRepositories(db),
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    clock,
    events: bus,
    boardEvents: bus,
    ...localIoDeps(createRepositories(db), {
      fs: new NodeFileSystem(root),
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
    path: join(root, 'a'),
  });
  const sent: { agentId: AgentId; input: InternalMessageInput }[] = [];
  const handoffs: unknown[] = [];
  const stopped: AgentId[] = [];
  /** `changeRunConfig` calls; the row changes as the supervisor changes it. */
  const runConfigs: { agentId: AgentId; patch: unknown }[] = [];
  /** Sends that fail before any goes through, as when a worker will not start. */
  const failing = { sends: 0 };
  const sendMessage = (agentId: AgentId, input: InternalMessageInput) => {
    if (failing.sends > 0) {
      failing.sends -= 1;
      return Promise.reject(new Error('worker did not start'));
    }
    sent.push({ agentId, input });
    return Promise.resolve();
  };
  const toolDeps: HostToolDeps = {
    spawnAgents: useCases.spawnAgents,
    board: makeBoardOperations(deps, { quietMs: 0 }),
    repos: deps.repos,
    tasks: useCases.tasks,
    taskSessions: useCases.taskSessions,
    clock,
    sendMessage,
    stop: (agentId: AgentId) => {
      stopped.push(agentId);
      return Promise.resolve();
    },
    peers: {
      agents: useCases.agents,
      machines: () => Promise.resolve([]),
      limit: new PeerRateLimit(),
      logger: pino({ level: 'silent' }),
    },
    models: () => Promise.resolve([...FALLBACK_MODELS]),
    changeRunConfig: async (agentId, patch) => {
      runConfigs.push({ agentId, patch });
      return (await useCases.agents.updateAgent(agentId, patch)).runtimeConfigChanged;
    },
    onHandoff: (request) => {
      handoffs.push(request);
      return Promise.resolve();
    },
  };
  const call = async (agentId: AgentId, name: string, args: unknown, hops = 0) => {
    const tool = hostTools(toolDeps, agentId, hops).find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.handler(args);
  };
  const json = async (agentId: AgentId, name: string, args: unknown, hops = 0) => {
    const outcome = await call(agentId, name, args, hops);
    if (outcome.isError === true) throw new Error(`${name}: ${outcome.text}`);
    return JSON.parse(outcome.text) as Record<string, unknown>;
  };
  const chat = async () =>
    (
      await useCases.agents.createAgent(project.id, {
        agentId: newAgentId(),
      })
    ).agent;
  /** A task with a session, as the owner would start it. */
  const taskWithSession = async (title: string) => {
    const { task } = await useCases.tasks.createTask(
      project.id,
      { id: crypto.randomUUID() as TaskId, title, brief: `Brief of ${title}` },
      'owner',
    );
    const agent = await startTaskSession(toolDeps, task.id, {}, 'owner');
    return { task, agent };
  };
  return {
    useCases,
    project,
    sent,
    handoffs,
    call,
    json,
    chat,
    taskWithSession,
    bus,
    otherPath: join(root, 'b'),
    toolDeps,
    repos: deps.repos,
    failing,
    stopped,
    runConfigs,
  };
};

// Some tests start many sessions, which takes longer than the default on a busy computer.
describe('task tools', { timeout: 30_000 }, () => {
  it('list, search and read the handoffs of a task', async () => {
    const { json, call, chat, useCases } = await setup();
    const adopt = async (title: string) => {
      const agent = await chat();
      const { created } = (await json(agent.id, 'task_create', {
        tasks: [{ title }],
        adopt: true,
      })) as { created: { taskId: TaskId }[] };
      const taskId = created[0]?.taskId;
      if (!taskId) throw new Error('no task');
      return { agent: agent.id, taskId };
    };
    const { agent, taskId } = await adopt('Export notes');
    const other = await adopt('Import notes');
    expect((await call(agent, 'handoff_log', {})).text).toBe('No handoffs.');

    await json(agent, 'handoff', {
      summary: '## Export button "half" done',
      nextStep: 'Error state',
      decisions: 'CSV, not JSON: 100% of the readers take it',
    });
    await json(agent, 'handoff', { summary: 'All done', nextStep: 'Close' });
    await json(other.agent, 'handoff', { summary: 'Reads CSV files', nextStep: 'Test' });

    const { text: list } = await call(other.agent, 'handoff_log', { taskId });
    expect(list.match(/^- /gm)).toHaveLength(2);
    expect(list).toContain('Next: Error state');
    expect(list).not.toContain('Reads CSV');

    const found = await call(agent, 'handoff_log', { query: 'csv 100%' });
    const id = /- ([0-9a-f-]{36}) /.exec(found.text)?.[1];
    expect(found.text.match(/^- /gm)).toHaveLength(1);
    expect((await call(agent, 'handoff_log', { query: '"HALF"' })).text).toContain(id);
    // The names of the stored fields are not the handoff's words.
    expect((await call(agent, 'handoff_log', { query: 'openQuestions' })).text).toMatch(/^No /);
    const board = await call(agent, 'handoff_log', { query: 'csv', scope: 'board' });
    expect(board.text.match(/^- /gm)).toHaveLength(2);

    const whole = await call(other.agent, 'handoff_log', { handoffId: id });
    expect(whole.text).toContain('CSV, not JSON');
    expect(whole.text).toContain('Next step: Error state');
    expect(whole.text).toContain(`written by the agent ${agent}`);

    expect((await useCases.tasks.getTask(taskId)).handoffCount).toBe(2);
    const packet = await useCases.taskSessions.packet(taskId, true, null, undefined, agent);
    expect(packet).toContain('1 earlier handoff of this task');
  });

  it('turn a chat into a task, report, post evidence and close', async () => {
    const { json, call, chat, useCases, handoffs } = await setup();
    const agent = await chat();
    const refused = await call(agent.id, 'report', { state: 'x' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('adopt: true');

    const { created } = (await json(agent.id, 'task_create', {
      tasks: [{ title: 'Fix login', brief: 'The login form loses the password' }],
      adopt: true,
    })) as { created: { taskId: TaskId; session: string }[] };
    const taskId = created[0]?.taskId;
    if (!taskId) throw new Error('no task');
    expect(created[0]?.session).toBe(agent.id);
    expect((await useCases.agents.getAgent(agent.id)).taskId).toBe(taskId);

    const { cards } = (await json(agent.id, 'report', {
      state: 'Found the cause',
      cards: [{ kind: 'finding', data: { claim: 'The form resets', evidence: 'form.ts:12' } }],
    })) as { cards: { cardId: string }[] };
    let detail = await useCases.tasks.getTask(taskId);
    expect(detail.task.state).toBe('Found the cause');
    expect(detail.task.lastTurn?.kind).toBe('report');
    expect(detail.journal.map((e) => e.type)).toContain('card_posted');

    await json(agent.id, 'resource_create', { kind: 'note', data: { text: '# Plan\n- [ ] Fix' } });
    const packet = await call(agent.id, 'task_get', {});
    expect(packet.text).toContain('The login form loses the password');
    // The task's standing notes come before its other cards.
    expect(packet.text.indexOf('note: Plan')).toBeGreaterThan(-1);
    expect(packet.text.indexOf('note: Plan')).toBeLessThan(packet.text.indexOf('The form resets'));

    await json(agent.id, 'handoff', { summary: 'Halfway', nextStep: 'Write the fix' });
    expect(handoffs).toEqual([expect.objectContaining({ sessionId: agent.id, taskId })]);
    // The handoff posts no card; the next chat's packet carries it.
    const after = await useCases.tasks.getTask(taskId);
    expect(after.cards.some((c) => c.kind === 'handoff')).toBe(false);
    const next = await useCases.taskSessions.packet(taskId, true, null, undefined, agent.id);
    expect(next).toContain('## Handoff from the last session');
    expect(next).toContain('Next step: Write the fix');

    const notEvidence = await call(agent.id, 'close', {
      outcome: 'done',
      summary: 'Fixed',
      evidence: [detail.cards[0]?.id],
    });
    expect(notEvidence.isError).toBe(true);
    await json(agent.id, 'close', {
      outcome: 'done',
      summary: 'Fixed',
      evidence: [cards[0]?.cardId],
    });
    detail = await useCases.tasks.getTask(taskId);
    expect(detail.task.lifecycle).toBe('done');
    expect(protocolCallOf('mcp__modelboard__close')).toBe('close');
    expect(protocolCallOf('task_get')).toBeNull();
  });

  it('stores the Needs you text from needs_you, shows it in task_get and clears it when empty', async () => {
    const { json, call, taskWithSession, useCases } = await setup();
    const { task, agent } = await taskWithSession('Ship it');
    const text = 'Decide on the flag. I recommend on.\n- DS-31.6 https://example.test/pr/1';
    const stored = (await json(agent.id, 'needs_you', { text })) as {
      length: number;
      updatedAt: string;
    };
    expect(stored.length).toBe(text.length);
    expect(stored.updatedAt).toBeTruthy();
    expect((await useCases.tasks.getCatchup(task.id))?.text).toBe(text);
    const packet = await call(agent.id, 'task_get', {});
    expect(packet.text).toContain('Needs you');
    expect(packet.text).toContain('Decide on the flag');

    await json(agent.id, 'needs_you', { text: '' });
    expect((await useCases.tasks.getCatchup(task.id))?.text).toBe('');
    expect((await call(agent.id, 'task_get', {})).text).not.toContain('Decide on the flag');
  });

  it('refuses a task key it does not know, naming it; adopt inside a task points to the top', async () => {
    const { call, chat, useCases, project } = await setup();
    const agent = await chat();
    const misplaced = await call(agent.id, 'task_create', {
      tasks: [{ title: 'Import issues', adopt: true }],
    });
    expect(misplaced.isError).toBe(true);
    expect(misplaced.text).toContain('`adopt` goes at the top level');
    const unknown = await call(agent.id, 'task_create', {
      tasks: [{ title: 'Import issues', priority: 'high' }],
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('priority');
    expect((await useCases.tasks.listTasks(project.id, 'open')).tasks).toEqual([]);
  });

  it('lets a chat retitle and close the tasks it created, and no others', async () => {
    const { json, call, chat, useCases } = await setup();
    const agent = await chat();
    const other = await chat();
    const { created } = (await json(agent.id, 'task_create', {
      tasks: [{ title: 'Import issues', brief: 'Move the open issues' }],
    })) as { created: [{ taskId: TaskId }] };
    const taskId = created[0].taskId;

    await json(agent.id, 'task_update', { taskId, title: 'Import the open issues' });
    expect((await useCases.tasks.getTask(taskId)).task.title).toBe('Import the open issues');
    const brief = await call(agent.id, 'task_update', { taskId, brief: 'Something else' });
    expect(brief.isError).toBe(true);
    expect((await call(other.id, 'task_update', { taskId, title: 'Mine' })).isError).toBe(true);
    const notTheirs = await call(other.id, 'task_close', {
      taskId,
      outcome: 'dropped',
      summary: 'x',
    });
    expect(notTheirs.isError).toBe(true);

    await json(agent.id, 'task_close', { taskId, outcome: 'done', summary: 'Imported 3' });
    expect((await useCases.tasks.getTask(taskId)).task.lifecycle).toBe('done');
  });

  it('merge a duplicate task this session requested into its own, stopping the duplicate', async () => {
    const { json, call, useCases, taskWithSession, repos, stopped } = await setup();
    const mine = await taskWithSession('Mine');
    const other = await taskWithSession('Other');
    const { created } = (await json(mine.agent.id, 'task_create', {
      tasks: [{ title: 'Duplicate', brief: 'Same work', start: 'now' }],
    })) as { created: { taskId: TaskId; session: AgentId }[] };
    const dup = created[0];
    if (!dup) throw new Error('no task');
    const agent = await repos.agents.findById(dup.session);
    if (!agent) throw new Error('no session');
    await repos.agents.updateRuntime(agent.id, { ...agent, status: 'running' }, agent.updatedAt);

    const refused = await call(mine.agent.id, 'task_merge', {
      from: other.task.id,
      into: mine.task.id,
    });
    expect(refused.isError).toBe(true);
    const result = await json(mine.agent.id, 'task_merge', {
      from: dup.taskId,
      into: mine.task.id,
    });
    expect(result).toMatchObject({ taskId: mine.task.id, merged: dup.taskId });
    expect(stopped).toEqual([dup.session]);
    const detail = await useCases.tasks.getTask(mine.task.id);
    expect(detail.sessions.map((s) => s.id)).toContain(dup.session);
  });

  it('start sub-tasks with the task packet, up to the start budget per tree per hour', async () => {
    const { json, taskWithSession, sent, useCases } = await setup();
    const { task, agent } = await taskWithSession('Parent');
    expect(sent[0]?.agentId).toBe(agent.id);
    expect(sent[0]?.input.source).toBe('user');
    expect(sent[0]?.input.text).toContain('Brief of Parent');
    expect(sent[0]?.input.text).toContain('the Needs you section');

    const batch = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        title: `Step ${String(i)}`,
        brief: `Do step ${String(i)}`,
        start: 'now',
      }));
    const first = (await json(agent.id, 'task_create', {
      tasks: [...batch(2), { title: 'After', dependsOn: [0, 1], start: 'when_ready' }],
    })) as { created: { taskId: TaskId; session: AgentId | null }[] };
    const [one] = first.created;
    if (!one?.session) throw new Error('not started');
    const child = await useCases.agents.getAgent(one.session);
    expect(child.taskId).toBe(one.taskId);
    expect(child.model).toBe(agent.model);
    const packet = sent.find((m) => m.agentId === one.session);
    expect(packet?.input.source).toEqual({ agentId: agent.id });
    expect(packet?.input.text).toContain('Do step 0');
    const detail = await useCases.tasks.getTask(task.id);
    expect(detail.children).toHaveLength(3);
    expect(detail.children.find((c) => c.title === 'After')?.startWhenReady).toBe(true);

    const tooMany = await json(agent.id, 'task_create', { tasks: batch(13) }).catch(
      (err: unknown) => err,
    );
    expect(tooMany).toBeInstanceOf(Error);

    // 2 started before; calls of 12 start the rest, the last one up to the limit.
    let started = 2;
    let calls = 0;
    while (started < STARTS_PER_TREE_PER_HOUR) {
      const filled = (await json(agent.id, 'task_create', { tasks: batch(12) })) as {
        created: { session: string | null }[];
      };
      started += filled.created.filter((c) => c.session !== null).length;
      calls++;
    }
    expect(started).toBe(STARTS_PER_TREE_PER_HOUR);
    expect(calls).toBe(Math.ceil((STARTS_PER_TREE_PER_HOUR - 2) / 12));
    // The limit is reached; the next call starts none and says what to do instead.
    const { created } = (await json(agent.id, 'task_create', { tasks: batch(2) })) as {
      created: { session: string | null; note?: string }[];
    };
    for (const c of created) {
      expect(c.session).toBeNull();
      expect(c.note).toContain(`${String(STARTS_PER_TREE_PER_HOUR)} tasks of this tree`);
      expect(c.note).toContain('Queued');
    }
  });

  it('queues a start the budget refuses and starts it in request order as the hour allows', async () => {
    let now = Date.UTC(2026, 0, 1);
    const { json, taskWithSession, toolDeps, useCases, repos } = await setup({
      now: () => new Date(now).toISOString() as Timestamp,
    });
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
    });
    const { agent } = await taskWithSession('Lead');
    const batch = (label: string, n: number) => ({
      tasks: Array.from({ length: n }, (_, i) => ({
        title: `${label} ${String(i)}`,
        brief: 'b',
        start: 'now',
      })),
    });
    const create = async (label: string, n: number) => {
      now += 1000;
      return (
        (await json(agent.id, 'task_create', batch(label, n))) as {
          created: { taskId: TaskId; session: AgentId | null; note?: string }[];
        }
      ).created;
    };
    // Half the budget at minute 0, the rest at minute 30.
    const half = STARTS_PER_TREE_PER_HOUR / 2;
    for (let i = 0; i < half; i += 10) await create('Early', 10);
    now += 30 * 60_000;
    for (let i = 0; i < half; i += 10) await create('Late', 10);
    // Over budget: queued, with the wait named.
    const refused = [
      ...(await create('Q1', 12)),
      ...(await create('Q2', 12)),
      ...(await create('Q3', 12)),
    ];
    for (const c of refused) {
      expect(c.session).toBeNull();
      expect(c.note).toMatch(/^Queued: .* starts by itself in about \d+ min/);
    }
    const startedIds = async () =>
      new Set((await repos.agents.listByTasks(refused.map((c) => c.taskId))).map((a) => a.taskId));
    await router.sweepQueued();
    expect((await startedIds()).size).toBe(0);
    // `start: no` takes the last one out of the queue.
    const last = refused[refused.length - 1]?.taskId;
    if (!last) throw new Error('nothing queued');
    await json(agent.id, 'task_update', { taskId: last, start: 'no' });
    // 31 minutes on, the early half has left the window: its slots go to the queue, oldest first.
    now += 31 * 60_000;
    await router.sweepQueued();
    const started = await startedIds();
    // The 30 freed slots go to the 30 oldest requests; the rest wait, the dequeued one out.
    expect(refused.slice(0, half).every((c) => started.has(c.taskId))).toBe(true);
    expect(started.size).toBe(half);
    expect(started.has(last)).toBe(false);
    await router.sweepQueued();
    expect((await startedIds()).size).toBe(half);
  });

  it('open_agents from a session on a task makes sub-tasks; from a chat, windows', async () => {
    const { json, taskWithSession, chat, useCases } = await setup();
    const { task, agent } = await taskWithSession('Parent');
    await json(agent.id, 'open_agents', { agents: [{ title: 'Helper', prompt: 'Help out' }] });
    expect((await useCases.tasks.getTask(task.id)).children.map((c) => c.title)).toEqual([
      'Helper',
    ]);
    const plain = await chat();
    const { opened } = (await json(plain.id, 'open_agents', {
      agents: [{ title: 'Other', prompt: 'Hi' }],
    })) as { opened: [{ agentId: AgentId }] };
    expect((await useCases.agents.getAgent(opened[0].agentId)).taskId).toBeNull();
  });

  it('route a sub-task’s ask to the requester and the answer back; batch sub-task news', async () => {
    const { json, taskWithSession, sent, bus, toolDeps, useCases, repos } = await setup();
    let timer: (() => void) | undefined;
    let now = 0;
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
      now: () => now,
      setTimer: (run) => {
        timer = run;
      },
    });
    bus.subscribe((hostEvent) => {
      if ('event' in hostEvent) router.handle(hostEvent.event);
    });
    const { task, agent: parent } = await taskWithSession('Parent');
    const { created } = (await json(parent.id, 'task_create', {
      tasks: [
        { title: 'A', brief: 'a', start: 'now' },
        { title: 'B', brief: 'b', start: 'now' },
      ],
    })) as { created: { taskId: TaskId; session: AgentId }[] };
    const [a, b] = created;
    if (!a || !b) throw new Error('not created');
    sent.length = 0;

    const { askId, audience } = (await json(a.session, 'ask', {
      kind: 'decision',
      text: 'Which library?',
      options: [{ label: 'zod' }, { label: 'yup' }],
      blocking: true,
    })) as { askId: string; audience: string };
    expect(audience).toBe('requester');
    await vi.waitFor(() => {
      expect(sent.some((m) => m.agentId === parent.id && m.input.text.includes(askId))).toBe(true);
    });
    const delivered = sent.find((m) => m.agentId === parent.id);
    expect(delivered?.input.source).toEqual({ agentId: a.session, agentSend: true, hops: 1 });

    await json(parent.id, 'ask_answer', { askId, optionId: 'a', text: 'zod, it is in use' });
    await vi.waitFor(() => {
      expect(sent.some((m) => m.agentId === a.session && m.input.text.includes('zod'))).toBe(true);
    });

    await json(parent.id, 'task_message', { taskId: b.taskId, text: 'Status?' });
    expect(sent.at(-1)).toMatchObject({
      agentId: b.session,
      input: { source: { agentSend: true, hops: 1 } },
    });

    sent.length = 0;
    const card = (await json(a.session, 'resource_create', {
      kind: 'test_result',
      data: { command: 'pnpm test', outcome: 'passed', passed: 3, failed: 0 },
    })) as { resourceId: string };
    await json(a.session, 'close', {
      outcome: 'done',
      summary: 'Chose zod',
      evidence: [card.resourceId],
    });
    await json(b.session, 'close', { outcome: 'dropped', summary: 'Not needed' });
    await vi.waitFor(() => {
      expect(timer).toBeDefined();
    });
    // Let the second close reach the batch before it is sent.
    await vi.waitFor(async () => {
      expect(
        (await useCases.tasks.getTask(task.id)).children.every((c) => c.lifecycle !== 'open'),
      ).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.filter((m) => m.agentId === parent.id)).toHaveLength(0);
    now = 30_000;
    timer?.();
    await vi.waitFor(() => {
      expect(sent.filter((m) => m.agentId === parent.id)).toHaveLength(1);
    });
    const news = sent.find((m) => m.agentId === parent.id)?.input.text ?? '';
    expect(news).toContain('Done (1):\n- ');
    expect(news).toContain('"A": Chose zod');
    expect(news).toContain('"B": dropped: Not needed');
  });
  it('holds done sub-tasks for a digest; urgent news or the last one at work sends it', async () => {
    const { json, taskWithSession, sent, bus, toolDeps, useCases, repos } = await setup();
    let now = 0;
    const timers: { at: number; run: () => void }[] = [];
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
      now: () => now,
      setTimer: (run, ms) => {
        timers.push({ at: now + ms, run });
      },
    });
    bus.subscribe((hostEvent) => {
      if ('event' in hostEvent) router.handle(hostEvent.event);
    });
    const { agent: parent } = await taskWithSession('Parent');
    const { created } = (await json(parent.id, 'task_create', {
      tasks: ['A', 'B', 'C', 'D', 'E', 'F'].map((title) => ({ title, brief: title, start: 'now' })),
    })) as { created: { taskId: TaskId; session: AgentId }[] };
    for (const { session } of created) {
      const agent = await repos.agents.findById(session);
      if (!agent) throw new Error('no session');
      await repos.agents.updateRuntime(session, { ...agent, status: 'running' }, agent.updatedAt);
    }
    const [a, b, c, d, e, f] = created;
    if (!a || !b || !c || !d || !e || !f) throw new Error('not created');
    const closed = async (child: { taskId: TaskId; session: AgentId }, outcome: string) => {
      await json(child.session, 'close', { outcome, summary: `Closed ${outcome}` });
      // Let the router take in the close.
      await new Promise((resolve) => setTimeout(resolve, 30));
    };
    const fire = () => {
      const due = timers.filter((t) => t.at <= now);
      timers.splice(0, timers.length, ...timers.filter((t) => t.at > now));
      for (const timer of due) timer.run();
    };
    const news = () => sent.filter((m) => m.agentId === parent.id).map((m) => m.input.text);
    sent.length = 0;

    // Three done closes within 10 min arrive as one message after the window.
    await closed(a, 'done');
    now = 60_000;
    await closed(b, 'done');
    now = 5 * 60_000;
    await closed(c, 'done');
    now = 9 * 60_000;
    fire();
    expect(news()).toHaveLength(0);
    now = 10 * 60_000;
    fire();
    await vi.waitFor(() => {
      expect(news()).toHaveLength(1);
    });
    expect(news()[0]).toMatch(/^Updates on sub-tasks of your task:\nDone \(3\):\n/);
    for (const title of ['A', 'B', 'C']) expect(news()[0]).toContain(`"${title}": Closed done`);

    // A dropped close goes within 30 s and takes the pending done close with it.
    await closed(d, 'done');
    now += 60_000;
    await closed(e, 'dropped');
    now += 30_000;
    fire();
    await vi.waitFor(() => {
      expect(news()).toHaveLength(2);
    });
    expect(news()[1]).toContain('"E": dropped: Closed dropped\nDone (1):\n- ');
    expect(news()[1]).toContain('"D": Closed done');

    // The last sub-task at work closes: sent at once.
    await closed(f, 'done');
    fire();
    await vi.waitFor(() => {
      expect(news()).toHaveLength(3);
    });
    expect(news()[2]).toContain('"F": Closed done');
    router.close();
  });

  it('routes sub-task news and replies to the chat of the task they belong to', async () => {
    const { json, taskWithSession, sent, bus, toolDeps, useCases, repos } = await setup();
    let timer: (() => void) | undefined;
    let now = 0;
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
      now: () => now,
      setTimer: (run) => {
        timer = run;
      },
    });
    bus.subscribe((hostEvent) => {
      if ('event' in hostEvent) router.handle(hostEvent.event);
    });
    const { task, agent: first } = await taskWithSession('Parent');
    const second = await startTaskSession(toolDeps, task.id, {}, 'owner');
    const create = async (chat: AgentId, title: string) => {
      const { created } = (await json(chat, 'task_create', {
        tasks: [{ title, brief: title, start: 'now' }],
      })) as { created: { taskId: TaskId; session: AgentId }[] };
      if (!created[0]) throw new Error('not created');
      return created[0];
    };
    const a = await create(first.id, 'A');
    const b = await create(second.id, 'B');

    // A sub-task writes to its requester: the chat that created it, not the newest.
    await json(a.session, 'task_message', { taskId: task.id, text: 'Started' });
    expect(sent.at(-1)).toMatchObject({ agentId: first.id });
    // The second chat writes to A; A's answer goes back to it.
    await json(second.id, 'task_message', { taskId: a.taskId, text: 'Need anything?' });
    await json(a.session, 'task_message', { taskId: task.id, text: 'No, thanks' });
    expect(sent.at(-1)).toMatchObject({ agentId: second.id });

    // The first chat is closed, and the second hands off to a third, which stays open.
    const at = toTimestamp(new Date());
    await repos.agents.setClosed(first.id, at, at);
    const third = await startTaskSession(toolDeps, task.id, { handoffFrom: second.id }, second.id);
    sent.length = 0;
    await json(a.session, 'close', { outcome: 'dropped', summary: 'A is not needed' });
    await json(b.session, 'close', { outcome: 'dropped', summary: 'B is not needed' });
    await vi.waitFor(async () => {
      expect(timer).toBeDefined();
      expect(
        (await useCases.tasks.getTask(task.id)).children.every((c) => c.lifecycle !== 'open'),
      ).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    now = 30_000;
    timer?.();
    await vi.waitFor(() => {
      expect(sent.some((m) => m.input.text.includes('Updates on sub-tasks'))).toBe(true);
    });
    const newsTo = (id: AgentId) =>
      sent
        .filter((m) => m.agentId === id)
        .map((m) => m.input.text)
        .join('\n');
    // The first chat is closed and another chat is open: both news go to the open one.
    expect(newsTo(third.id)).toContain('A is not needed');
    expect(newsTo(third.id)).toContain('B is not needed');
    expect(newsTo(first.id)).toBe('');
    expect((await repos.agents.findById(first.id))?.closedAt).not.toBeNull();
  });

  it('tells the requester once when a sub-task sits idle and open, not while jobs run', async () => {
    const { json, taskWithSession, sent, toolDeps, useCases, repos } = await setup();
    let timer: (() => void) | undefined;
    const start = Date.parse('2026-12-14T10:00:00.000Z');
    let now = start;
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      lastReply: () => Promise.resolve('Merged and deployed.\nAll tests pass.'),
      logger: { warn: () => undefined, error: () => undefined },
      now: () => now,
      setTimer: (run) => {
        timer = run;
      },
    });
    const { agent: parent } = await taskWithSession('Parent');
    const { created } = (await json(parent.id, 'task_create', {
      tasks: [{ title: 'A', brief: 'a', start: 'now' }],
    })) as { created: { taskId: TaskId; session: AgentId }[] };
    const a = created[0];
    if (!a) throw new Error('not created');
    const ended = toTimestamp(new Date(start));
    const idleWith = async (backgroundJobs: number) => {
      const agent = await repos.agents.findById(a.session);
      if (!agent) throw new Error('no session');
      await repos.agents.updateRuntime(
        a.session,
        { ...agent, status: 'idle', turnStartedAt: ended, lastActivityAt: ended, backgroundJobs },
        ended,
      );
    };
    await useCases.tasks.recordTurn(a.taskId, {
      lastTurn: { kind: 'none', at: ended, waitsOnChildren: false, proseQuestion: false },
    });
    sent.length = 0;
    const news = () => sent.filter((m) => m.input.text.includes('Updates on sub-tasks'));

    // Idle for less than the delay, then with a background job: nothing.
    await idleWith(0);
    now = start + 60_000;
    await router.sweepIdle();
    await idleWith(1);
    now = start + 5 * 60_000;
    await router.sweepIdle();
    expect(timer).toBeUndefined();

    await idleWith(0);
    await router.sweepIdle();
    await router.sweepIdle();
    now += 30_000;
    timer?.();
    await vi.waitFor(() => {
      expect(news()).toHaveLength(1);
    });
    expect(news()[0]?.agentId).toBe(parent.id);
    expect(news()[0]?.input.text).toContain(
      '"A": idle without closing. Its last message: Merged and deployed. All tests pass.',
    );
    // Once per idle period.
    timer = undefined;
    now += 60_000;
    await router.sweepIdle();
    expect(timer).toBeUndefined();
    router.close();
  });

  it('keeps every agent start within the budget per tree per hour, also when calls run at once', async () => {
    const { json, call, taskWithSession, chat, useCases } = await setup();
    const { agent } = await taskWithSession('Parent');
    const batch = (n: number, parentId?: null) =>
      Array.from({ length: n }, (_, i) => ({
        title: `Step ${String(i)}`,
        brief: 'Go',
        start: 'now',
        ...(parentId === null && { parentId }),
      }));
    interface Created {
      created: { taskId: TaskId; session: string | null }[];
    }
    // More calls of 12 than the budget takes, at once.
    const calls = Math.ceil(STARTS_PER_TREE_PER_HOUR / 12) + 1;
    // Top-level tasks made from a session still count in its tree.
    const results = (await Promise.all([
      ...Array.from({ length: calls - 1 }, () =>
        json(agent.id, 'task_create', { tasks: batch(12) }),
      ),
      json(agent.id, 'task_create', { tasks: batch(12, null) }),
    ])) as unknown as Created[];
    const all = results.flatMap((r) => r.created);
    expect(all.filter((c) => c.session !== null)).toHaveLength(STARTS_PER_TREE_PER_HOUR);
    const todo = all.find((c) => c.session === null);
    if (!todo) throw new Error('all started');
    // A requester's message would start the to-do: refused at the limit.
    const refused = await call(agent.id, 'task_message', { taskId: todo.taskId, text: 'Go' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain(String(STARTS_PER_TREE_PER_HOUR));
    expect(refused.text).toContain('Queued');
    expect(await useCases.taskSessions.sessionsOf(todo.taskId)).toHaveLength(0);

    // A chat's top-level tasks share one budget.
    const helper = await chat();
    const fromChat = (await Promise.all(
      Array.from({ length: calls }, () => json(helper.id, 'task_create', { tasks: batch(12) })),
    )) as unknown as Created[];
    expect(fromChat.flatMap((r) => r.created).filter((c) => c.session !== null)).toHaveLength(
      STARTS_PER_TREE_PER_HOUR,
    );
  });

  it('starts one session when two starts race, and resends a packet that failed', async () => {
    const { toolDeps, useCases, project, sent, failing } = await setup();
    const { task } = await useCases.tasks.createTask(
      project.id,
      { id: crypto.randomUUID() as TaskId, title: 'Race', brief: 'Run' },
      'owner',
    );
    const results = await Promise.allSettled([
      startTaskSession(toolDeps, task.id, {}, 'system'),
      startTaskSession(toolDeps, task.id, {}, 'system'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const reasons = results.flatMap((r): unknown[] => (r.status === 'rejected' ? [r.reason] : []));
    expect(reasons[0]).toBeInstanceOf(ConflictError);
    expect(await useCases.taskSessions.sessionsOf(task.id)).toHaveLength(1);

    const { task: other } = await useCases.tasks.createTask(
      project.id,
      { id: crypto.randomUUID() as TaskId, title: 'Flaky', brief: 'Run' },
      'owner',
    );
    failing.sends = 1;
    const session = await startTaskSession(toolDeps, other.id, {}, 'owner');
    expect(await useCases.taskSessions.sessionsOf(other.id)).toHaveLength(1);
    const packets = sent.filter((m) => m.agentId === session.id);
    expect(packets).toHaveLength(1);
    expect(packets[0]?.input.text).toContain('Flaky');
  });

  it('changes a sub-task’s brief until it starts, then refuses it', async () => {
    const { json, call, taskWithSession, useCases, sent } = await setup();
    const lead = await taskWithSession('Lead');
    const other = await taskWithSession('Other');
    const { created } = (await json(lead.agent.id, 'task_create', {
      tasks: [{ title: 'Panel', brief: 'Build the panel with tabs' }],
    })) as { created: [{ taskId: TaskId }] };
    const sub = created[0].taskId;

    const notRequester = await call(other.agent.id, 'task_update', { taskId: sub, brief: 'No' });
    expect(notRequester.isError).toBe(true);
    await json(lead.agent.id, 'task_update', {
      taskId: sub,
      title: 'Panel, no tabs',
      brief: 'Build the panel as one list',
    });
    sent.length = 0;
    const { session } = (await json(lead.agent.id, 'task_update', {
      taskId: sub,
      start: 'now',
    })) as { session: AgentId };
    const packet = sent.find((m) => m.agentId === session)?.input.text ?? '';
    expect(packet).toContain('Panel, no tabs');
    expect(packet).toContain('Build the panel as one list');
    expect(packet).not.toContain('with tabs');

    // Started: the brief stays, the title still changes, and nothing goes to the session.
    sent.length = 0;
    const refused = await call(lead.agent.id, 'task_update', { taskId: sub, brief: 'A grid' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('task_message');
    await expect(
      useCases.tasks.changeBrief(sub, { changeId: newTaskEventId(), brief: 'A grid' }, 'owner'),
    ).rejects.toThrow(/started/);
    const renamed = (await json(lead.agent.id, 'task_update', { taskId: sub, title: 'Grid' })) as {
      changed: boolean;
    };
    expect(renamed.changed).toBe(true);
    expect(await useCases.taskSessions.packet(sub, true)).toContain('Build the panel as one list');
    expect(sent).toEqual([]);
  });

  it('sets a sub-task’s model and effort for its first session, then switches its session', async () => {
    const { json, taskWithSession, useCases, runConfigs } = await setup();
    const lead = await taskWithSession('Lead');
    const { created } = (await json(lead.agent.id, 'task_create', {
      tasks: [{ title: 'Panel', brief: 'Build the panel', model: 'sonnet' }],
    })) as { created: [{ taskId: TaskId }] };
    const sub = created[0].taskId;
    expect((await useCases.tasks.getTask(sub)).task.sessionModel).toBe('sonnet');

    const before = await json(lead.agent.id, 'task_update', {
      taskId: sub,
      model: 'haiku',
      effort: 'low',
    });
    expect(before).toMatchObject({ model: 'haiku', effort: 'low', applies: /first session/ });
    const { session } = (await json(lead.agent.id, 'task_update', {
      taskId: sub,
      start: 'now',
    })) as { session: AgentId };
    expect(await useCases.agents.getAgent(session)).toMatchObject({
      model: 'haiku',
      effort: 'low',
    });
    expect(runConfigs).toEqual([]);

    const after = await json(lead.agent.id, 'task_update', {
      taskId: sub,
      model: 'opus',
      effort: 'high',
    });
    expect(after).toMatchObject({ session, applies: /next turn/ });
    expect(runConfigs).toEqual([{ agentId: session, patch: { model: 'opus', effort: 'high' } }]);
    expect(await useCases.agents.getAgent(session)).toMatchObject({
      model: 'opus',
      effort: 'high',
    });
    // The task's own values were for its first session only.
    expect((await useCases.tasks.getTask(sub)).task.sessionModel).toBe('haiku');
  });

  it('refuses a model the machine does not offer, and a task outside the caller’s subtree', async () => {
    const { json, call, taskWithSession, useCases, runConfigs } = await setup();
    const lead = await taskWithSession('Lead');
    const other = await taskWithSession('Other');
    const { created } = (await json(lead.agent.id, 'task_create', {
      tasks: [{ title: 'Panel', brief: 'Build the panel' }],
    })) as { created: [{ taskId: TaskId }] };
    const sub = created[0].taskId;

    const unknown = await call(lead.agent.id, 'task_update', { taskId: sub, model: 'gpt-9' });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('"gpt-9" is not offered');
    expect(unknown.text).toContain('sonnet, opus, haiku');

    const stranger = await call(other.agent.id, 'task_update', { taskId: sub, model: 'opus' });
    expect(stranger.isError).toBe(true);
    const notBelow = await call(other.agent.id, 'task_update', {
      taskId: lead.task.id,
      effort: 'max',
    });
    expect(notBelow.isError).toBe(true);
    expect((await useCases.tasks.getTask(sub)).task.sessionModel).toBeNull();
    expect(runConfigs).toEqual([]);
  });

  it('reads and messages a task of another project by key, and refuses an unknown key', async () => {
    const { json, call, chat, useCases, toolDeps, sent, otherPath } = await setup();
    const { project: other } = await useCases.projects.openProject({
      id: newProjectId(),
      path: otherPath,
    });
    const { task } = await useCases.tasks.createTask(
      other.id,
      { id: crypto.randomUUID() as TaskId, title: 'Queue health', brief: 'Watch the queue' },
      'owner',
    );
    const target = await startTaskSession(toolDeps, task.id, {}, 'owner');
    const key = `${other.taskKey}-${String(task.number)}`;
    const asker = await chat();

    const packet = await call(asker.id, 'task_read', { taskId: key.toLowerCase() });
    expect(packet.text).toContain('Watch the queue');

    const listed = await call(asker.id, 'agents_list', {});
    expect(listed.text).toContain(`${target.id} ${key} "Queue health"`);

    sent.length = 0;
    const reply = await json(asker.id, 'task_message', { taskId: key, text: 'Is it stuck?' });
    expect(reply).toMatchObject({ task: key, sentTo: target.id });
    expect(sent.map((m) => m.agentId)).toEqual([target.id]);

    const unknown = await call(asker.id, 'task_message', { taskId: 'ZZZ-99', text: 'Hi' });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toBe('No task ZZZ-99 on this board');
    // Writes stay in the caller's project.
    const write = await call(asker.id, 'task_update', { taskId: key, title: 'Renamed' });
    expect(write.isError).toBe(true);
    expect(write.text).toContain('another project');
  });

  it('lists the closed sub-tasks of the task `taskId` names, for a caller outside it', async () => {
    const { json, chat, taskWithSession } = await setup();
    const lead = await taskWithSession('Lead');
    const { created } = (await json(lead.agent.id, 'task_create', {
      tasks: [{ title: 'Finished part' }, { title: 'Open part' }],
    })) as { created: { taskId: TaskId }[] };
    await json(lead.agent.id, 'task_close', {
      taskId: created[0]?.taskId,
      outcome: 'done',
      summary: 'Built and tested.',
    });
    const outsider = await chat();

    const { tasks } = (await json(outsider.id, 'task_list', {
      taskId: lead.task.id,
      scope: 'children',
      lifecycle: 'closed',
    })) as { tasks: { title: string }[] };

    expect(tasks.map((t) => t.title)).toEqual(['Finished part']);
  });

  it('lets a session above an imported task steer and start it, and no unrelated one', async () => {
    const { json, call, chat, taskWithSession, sent } = await setup();
    const lead = await taskWithSession('Lead');
    const other = await taskWithSession('Other');
    const { created: mids } = (await json(lead.agent.id, 'task_create', {
      tasks: [{ title: 'Area', brief: 'Group the imported issues' }],
    })) as { created: [{ taskId: TaskId }] };
    // An import from a chat: the task has a parent but no requester.
    const importer = await chat();
    const { created } = (await json(importer.id, 'task_create', {
      tasks: [{ title: 'Issue 7', brief: 'As filed', parentId: mids[0].taskId }],
    })) as { created: [{ taskId: TaskId }] };
    const sub = created[0].taskId;

    expect((await call(other.agent.id, 'task_update', { taskId: sub, brief: 'No' })).isError).toBe(
      true,
    );
    expect((await call(other.agent.id, 'task_message', { taskId: sub, text: 'Go' })).isError).toBe(
      true,
    );

    await json(lead.agent.id, 'task_update', { taskId: sub, brief: 'Fix issue 7 in the parser' });
    sent.length = 0;
    const { started } = (await json(lead.agent.id, 'task_message', {
      taskId: sub,
      text: 'Start with the failing test',
    })) as { started: AgentId };
    const packet = sent.find((m) => m.agentId === started)?.input.text ?? '';
    expect(packet).toContain('Fix issue 7 in the parser');
    expect(packet).toContain('Start with the failing test');
  });

  it('starts a when_ready task once its dependencies are done', async () => {
    const { json, taskWithSession, bus, toolDeps, useCases, repos, sent } = await setup();
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
      setTimer: () => undefined,
    });
    bus.subscribe((hostEvent) => {
      if ('event' in hostEvent) router.handle(hostEvent.event);
    });
    const { agent } = await taskWithSession('Parent');
    const { created } = (await json(agent.id, 'task_create', {
      tasks: [
        { title: 'First', brief: 'one', start: 'now' },
        { title: 'Then', brief: 'two', dependsOn: [0], start: 'when_ready' },
      ],
    })) as { created: [{ session: AgentId; taskId: TaskId }, { taskId: TaskId }] };
    const [first, then] = created;
    const card = (await json(first.session, 'resource_create', {
      kind: 'finding',
      data: { claim: 'Works', evidence: 'ran it' },
    })) as { resourceId: string };
    await json(first.session, 'close', {
      outcome: 'done',
      summary: 'ok',
      evidence: [card.resourceId],
    });
    await vi.waitFor(async () => {
      expect(await useCases.taskSessions.sessionsOf(then.taskId)).toHaveLength(1);
    });
    const started = (await useCases.taskSessions.sessionsOf(then.taskId))[0];
    expect(sent.find((m) => m.agentId === started?.id)?.input.text).toContain('two');
    const journal = (await useCases.tasks.getTask(then.taskId)).journal.map((e) => e.type);
    expect(journal).toContain('dependency_closed');
  });

  it('refuses resource writes outside the caller’s tasks', async () => {
    const { call, json, taskWithSession } = await setup();
    const { agent } = await taskWithSession('Mine');
    const { agent: stranger, task: theirs } = await taskWithSession('Theirs');
    const foreign = await call(agent.id, 'resource_create', {
      taskId: theirs.id,
      kind: 'note',
      data: { text: 'mine now' },
    });
    expect(foreign.isError).toBe(true);
    const own = (await json(stranger.id, 'resource_create', {
      kind: 'note',
      data: { text: 'theirs' },
    })) as { resourceId: string };
    const theirsId = { resourceId: own.resourceId };
    expect((await call(agent.id, 'resource_delete', theirsId)).isError).toBe(true);
    expect((await call(agent.id, 'resource_read', theirsId)).isError).toBeUndefined();
    const pointer = await call(agent.id, 'resource_create', { kind: 'pointer', data: {} });
    expect(pointer.isError).toBe(true);
  });

  it('ends a chain of asks and answers between tasks after PEER_HOPS_MAX messages', async () => {
    const { json, taskWithSession, bus, toolDeps, useCases, repos, sent } = await setup();
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
      setTimer: () => undefined,
    });
    bus.subscribe((hostEvent) => {
      if ('event' in hostEvent) router.handle(hostEvent.event);
    });
    const { agent: parent } = await taskWithSession('Parent');
    const { created } = (await json(parent.id, 'task_create', {
      tasks: [{ title: 'Child', brief: 'c', start: 'now' }],
    })) as { created: [{ session: AgentId; taskId: TaskId }] };
    const child = created[0].session;
    const toParent = () =>
      sent.filter(
        (m) =>
          m.agentId === parent.id && m.input.source !== 'user' && m.input.text.includes('asks you'),
      );
    // Each side answers in a turn that the other's message started: hops grow by one.
    const { askId } = (await json(
      child,
      'ask',
      { kind: 'question', text: 'One?', blocking: true },
      PEER_HOPS_MAX - 2,
    )) as { askId: string };
    await vi.waitFor(() => {
      expect(toParent()).toHaveLength(1);
    });
    expect(toParent()[0]?.input.source).toMatchObject({ hops: PEER_HOPS_MAX - 1 });
    await json(parent.id, 'ask_answer', { askId, text: 'yes' }, PEER_HOPS_MAX - 1);
    await vi.waitFor(() => {
      expect(sent.filter((m) => m.agentId === child)).toHaveLength(2);
    });
    expect(sent.filter((m) => m.agentId === child)[1]?.input.source).toMatchObject({
      hops: PEER_HOPS_MAX,
    });
    const second = (await json(
      child,
      'ask',
      { kind: 'question', text: 'Two?', blocking: true },
      PEER_HOPS_MAX,
    )) as { askId: AskId };
    await vi.waitFor(async () => {
      expect((await repos.asks.findById(second.askId))?.audience).toBe('owner');
    });
    expect(toParent()).toHaveLength(1);
  });
  it('delivers an answer recorded while the host was down once, after it starts', async () => {
    const { json, taskWithSession, toolDeps, useCases, repos, sent } = await setup();
    const routerFor = () =>
      new TaskRouter({
        repos,
        tasks: useCases.tasks,
        taskSessions: useCases.taskSessions,
        sendMessage: toolDeps.sendMessage,
        startTaskSession: (taskId, options, actor) =>
          startTaskSession(toolDeps, taskId, options, actor),
        logger: { warn: () => undefined, error: () => undefined },
        setTimer: () => undefined,
      });
    const { agent: parent } = await taskWithSession('Parent');
    const { created } = (await json(parent.id, 'task_create', {
      tasks: [{ title: 'Child', brief: 'c', start: 'now' }],
    })) as { created: [{ session: AgentId }] };
    const child = created[0].session;
    // No router runs: the host is down while the ask is made and the owner answers.
    const { askId } = (await json(child, 'ask', {
      kind: 'question',
      text: 'Which?',
      blocking: true,
    })) as { askId: AskId };
    await useCases.tasks.answerAsk(askId, { optionId: null, text: 'This one' }, 'owner');
    const answers = () =>
      sent.filter((m) => m.agentId === child && m.input.text.includes('was answered'));
    await routerFor().recover();
    expect(answers()).toHaveLength(1);
    expect(answers()[0]?.input.text).toContain('This one');
    await routerFor().recover();
    expect(answers()).toHaveLength(1);
  });

  it('routes no answer of a permission ask or a withdrawn one, and no quiet stall', async () => {
    const { json, taskWithSession, toolDeps, useCases, repos, sent } = await setup();
    let timers = 0;
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
      taskSessions: useCases.taskSessions,
      sendMessage: toolDeps.sendMessage,
      startTaskSession: (taskId, options, actor) =>
        startTaskSession(toolDeps, taskId, options, actor),
      logger: { warn: () => undefined, error: () => undefined },
      setTimer: () => {
        timers += 1;
      },
    });
    const { agent: parent } = await taskWithSession('Parent');
    const { created } = (await json(parent.id, 'task_create', {
      tasks: [{ title: 'Child', brief: 'c', start: 'now' }],
    })) as { created: [{ session: AgentId; taskId: TaskId }] };
    const { session: child, taskId } = created[0];
    // What the host opens for the worker's permission request, with the request's mark.
    const opened = (kind: 'approval' | 'question') =>
      useCases.tasks.openAsk(
        {
          id: crypto.randomUUID() as AskId,
          taskId,
          sessionId: child,
          kind,
          text: `Run it? (${kind})`,
          options:
            kind === 'approval'
              ? [
                  { id: 'allow', label: 'Allow', consequence: null },
                  { id: 'deny', label: 'Deny', consequence: null },
                ]
              : [],
          defaultOptionId: null,
          blocking: true,
          whileWaiting: null,
          audience: 'owner',
        },
        child,
      );
    const { ask: approval } = await opened('approval');
    await repos.marks.insert({
      id: approval.id as string as EntryId,
      agentId: child,
      kind: 'permission_request',
      sessionOrdinal: null,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: { decision: 'pending' },
      createdAt: toTimestamp(new Date()),
    });
    const { ask: withdrawn } = await opened('question');
    const { askId } = (await json(child, 'ask', {
      kind: 'question',
      text: 'Which?',
      blocking: true,
    })) as { askId: AskId };
    await useCases.tasks.answerAsk(approval.id, { optionId: 'allow', text: '' }, 'owner');
    await useCases.tasks.answerAsk(withdrawn.id, { optionId: null, text: 'Withdrawn.' }, 'system');
    await useCases.tasks.answerAsk(askId, { optionId: null, text: 'This one' }, 'owner');
    await useCases.tasks.recordTurn(taskId, {
      stall: {
        reason: 'no_output',
        at: toTimestamp(new Date()),
        detail: 'No output for 15 minutes while working.',
        resetsAt: null,
      },
    });
    sent.length = 0;

    await router.recover();
    expect(sent.map((m) => [m.agentId, m.input.text.split('\n')[0]])).toEqual([
      [child, `Your ask ${askId} ("Which?") was answered by the owner:`],
    ]);
    expect(timers).toBe(0);
  });
});
