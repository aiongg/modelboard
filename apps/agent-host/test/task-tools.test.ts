import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardOperations,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_GIT,
  NO_GITHUB,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_TRANSCRIPTS,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import { newAgentId, newItemId, newProjectId, protocolCallOf } from '@modelboard/shared';
import type { AgentId, InternalMessageInput, PeerRequest, TaskId } from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostEventBus } from '../src/link/event-bus.ts';
import { TaskRouter } from '../src/tasks/task-router.ts';
import { hostTools } from '../src/tools/index.ts';
import type { HostToolDeps } from '../src/tools/index.ts';
import { startTaskSession } from '../src/tools/task-binding.ts';

let db: ReturnType<typeof createDatabase>['db'];

beforeEach(async () => {
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
  await runMigrations({ db, dialect: 'sqlite' });
});

afterEach(async () => {
  await db.destroy();
});

/** A host with real use cases over an in-memory database and a fake runtime: messages are recorded. */
const setup = async () => {
  const bus = new HostEventBus();
  const deps = {
    repos: createRepositories(db),
    tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
    clock: systemClock,
    events: bus,
    boardEvents: bus,
    fs: new NodeFileSystem('/'),
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve('/x') },
    chatSearch: NO_CHAT_SEARCH,
    quota: NO_QUOTA,
    textSearch: NO_TEXT_SEARCH,
    github: NO_GITHUB,
    transcripts: NO_TRANSCRIPTS,
    git: NO_GIT,
  };
  const useCases = makeUseCases(deps);
  const { project } = await useCases.projects.openProject({ id: newProjectId(), path: '/' });
  const sent: { agentId: AgentId; input: InternalMessageInput }[] = [];
  const peerSends: PeerRequest[] = [];
  const handoffs: unknown[] = [];
  const sendMessage = (agentId: AgentId, input: InternalMessageInput) => {
    sent.push({ agentId, input });
    return Promise.resolve();
  };
  const toolDeps: HostToolDeps = {
    spawnAgents: useCases.spawnAgents,
    board: makeBoardOperations(deps, { quietMs: 0 }),
    repos: deps.repos,
    tasks: useCases.tasks,
    taskSessions: useCases.taskSessions,
    clock: systemClock,
    sendMessage,
    peer: (request) => {
      peerSends.push(request);
      return Promise.resolve({ status: 202, body: null });
    },
    onHandoff: (request) => {
      handoffs.push(request);
      return Promise.resolve();
    },
  };
  const call = async (agentId: AgentId, name: string, args: unknown) => {
    const tool = hostTools(toolDeps, agentId).find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.handler(args);
  };
  const json = async (agentId: AgentId, name: string, args: unknown) => {
    const outcome = await call(agentId, name, args);
    if (outcome.isError === true) throw new Error(`${name}: ${outcome.text}`);
    return JSON.parse(outcome.text) as Record<string, unknown>;
  };
  const chat = async () =>
    (
      await useCases.agents.createAgent(project.id, {
        agentId: newAgentId(),
        itemId: newItemId(),
        x: 0,
        y: 0,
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
    peerSends,
    handoffs,
    call,
    json,
    chat,
    taskWithSession,
    bus,
    toolDeps,
    repos: deps.repos,
  };
};

describe('task tools', () => {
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

    const packet = await call(agent.id, 'task_get', {});
    expect(packet.text).toContain('The login form loses the password');
    expect(packet.text).toContain('The form resets');

    await json(agent.id, 'handoff', { summary: 'Halfway', nextStep: 'Write the fix' });
    expect(handoffs).toEqual([expect.objectContaining({ sessionId: agent.id, taskId })]);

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

  it('start sub-tasks with the task packet, up to 50 per tree', async () => {
    const { json, taskWithSession, sent, useCases } = await setup();
    const { task, agent } = await taskWithSession('Parent');
    expect(sent[0]?.agentId).toBe(agent.id);
    expect(sent[0]?.input.source).toBe('user');
    expect(sent[0]?.input.text).toContain('Brief of Parent');
    expect(sent[0]?.input.text).toContain('End every turn');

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

    let notStarted = 0;
    for (let i = 0; i < 4; i++) {
      const { created } = (await json(agent.id, 'task_create', { tasks: batch(12) })) as {
        created: { session: string | null }[];
      };
      notStarted += created.filter((c) => c.session === null).length;
    }
    // 2 started before, 48 of these 48; the next call starts none.
    expect(notStarted).toBe(0);
    const { created } = (await json(agent.id, 'task_create', { tasks: batch(2) })) as {
      created: { session: string | null; note?: string }[];
    };
    expect(created.every((c) => c.session === null && c.note?.includes('50'))).toBe(true);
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
    })) as { opened: { agentId: AgentId }[] };
    expect((await useCases.agents.getAgent(opened[0]?.agentId as AgentId)).taskId).toBeNull();
  });

  it('route a sub-task’s ask to the requester and the answer back; batch sub-task news', async () => {
    const { json, taskWithSession, sent, bus, toolDeps, useCases, peerSends, repos } =
      await setup();
    let timer: (() => void) | undefined;
    let now = 0;
    const router = new TaskRouter({
      repos,
      tasks: useCases.tasks,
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
    expect(peerSends.at(-1)).toMatchObject({ op: 'send', agentId: b.session, hops: 1 });

    sent.length = 0;
    const card = (await json(a.session, 'card_create', {
      kind: 'test_result',
      data: { command: 'pnpm test', outcome: 'passed', passed: 3, failed: 0 },
    })) as { cardId: string };
    await json(a.session, 'close', {
      outcome: 'done',
      summary: 'Chose zod',
      evidence: [card.cardId],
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
    expect(news).toContain('"A": done: Chose zod');
    expect(news).toContain('"B": dropped: Not needed');
  });
});
