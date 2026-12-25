import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { newAgentId, newMessageId, newTaskId } from '@modelboard/shared';
import type { Agent, AgentId, MessageId, ProjectId, TaskId, Timestamp } from '@modelboard/shared';
import { afterEach, expect, it } from 'vitest';
import { turnResult } from '../../agent-host/test/fakes.ts';
import type { FakeSession } from '../../agent-host/test/fakes.ts';
import { transcriptPath } from '../../agent-host/src/sessions/transcripts.ts';
import { startTwoBoards, until } from './two-boards.ts';
import type { Board, TwoBoards } from './two-boards.ts';

/**
 * The hub's handoff guard over whole instances: sizes are read from session files, as for any
 * worker release, and the workers here do not remind their agent themselves.
 */

const PROMPT_WAIT_MS = 1_500;
const OWNER_TALK_MS = 1_500;
/** Long enough for several ticks of the guard. */
const QUIET_MS = 500;

let boards: TwoBoards | null = null;
afterEach(async () => {
  await boards?.close();
  boards = null;
});

const start = async (): Promise<TwoBoards> => {
  boards = await startTwoBoards({
    outboxRefreshMs: 50,
    host: {
      handoffGuard: {
        tickMs: 25,
        promptWaitMs: PROMPT_WAIT_MS,
        ownerTalkMs: OWNER_TALK_MS,
        sizeSettlesMs: 0,
        turnSettlesMs: 100,
      },
      contextSampleMs: 25,
    },
  });
  return boards;
};

const quiet = () => new Promise((resolve) => setTimeout(resolve, QUIET_MS));

const send = async (board: Board, agentId: AgentId, text: string): Promise<MessageId> => {
  const messageId = newMessageId();
  await board.call(
    'POST',
    `/api/agents/${agentId}/messages`,
    { messageId, text, attachments: [] },
    202,
  );
  return messageId;
};

const got = (session: FakeSession, part: string): number =>
  session.sent.filter((text) => text.includes(part)).length;

const sessionWith = (board: Board, part: string): Promise<FakeSession> =>
  until(`a session to get "${part}"`, () => board.runtime.sessions.find((s) => got(s, part) > 0));

/** The model's next request in the session reads `tokens`, as its session file tells. */
const grow = async (board: Board, id: AgentId, session: FakeSession, tokens: number) => {
  session.context.usedTokens = tokens;
  const agent = await until('the agent to have a session', async () => {
    const found = await board.repos.agents.findById(id);
    return found?.claudeSessionId ? found : undefined;
  });
  const project = await board.repos.projects.findById(agent.projectId);
  const path = transcriptPath(
    join(board.dir, 'claude'),
    project?.path ?? '',
    agent.claudeSessionId ?? '',
  );
  mkdirSync(dirname(path), { recursive: true });
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: tokens };
  appendFileSync(path, `${JSON.stringify({ type: 'assistant', message: { usage } })}\n`);
};

/** Sends the agent a message and starts its first turn in a window of 1M tokens. */
const working = async (board: Board, id: AgentId, text: string, on = board) => {
  await send(board, id, text);
  const session = await sessionWith(on, text);
  session.context.maxTokens = 1_000_000;
  session.emit({ type: 'session', sessionId: crypto.randomUUID() });
  return session;
};

const statusIs = (board: Board, id: AgentId, status: Agent['status']) =>
  until(`the agent to be ${status}`, async () => {
    return (await board.repos.agents.findById(id))?.status === status;
  });

/** A task with a session at work on `text`. */
const newTask = async (board: Board) => {
  const { projectId } = (await boards?.newChat(board)) ?? { projectId: '' as ProjectId };
  const taskId: TaskId = newTaskId();
  await board.call(
    'POST',
    `/api/projects/${projectId}/tasks`,
    { id: taskId, title: 'Long work' },
    201,
  );
  const sessionId = newAgentId();
  await board.call(
    'POST',
    `/api/tasks/${taskId}/sessions`,
    { sessionId, messageId: newMessageId() },
    201,
  );
  return { taskId, agentId: sessionId };
};

const callHandoff = async (session: FakeSession, summary: string) => {
  const tool = session.spec.tools.find((t) => t.name === 'handoff');
  const outcome = await tool?.handler({ summary, nextStep: 'Go on.', openQuestions: [] });
  expect(outcome?.isError).not.toBe(true);
};

/** The turn fails as Claude's does once the conversation no longer fits. */
const failTooLong = (session: FakeSession) => {
  session.emit({
    type: 'turn_end',
    entry: { ...turnResult(true), error: 'Prompt is too long' },
  });
};

/** A task session that did one turn, then got `text`. */
const taskAt = async (board: Board, text: string) => {
  const { taskId, agentId } = await newTask(board);
  const session = await sessionWith(board, 'Long work');
  session.context.maxTokens = 1_000_000;
  session.emit({ type: 'session', sessionId: crypto.randomUUID() });
  session.endTurn();
  await statusIs(board, agentId, 'idle');
  await send(board, agentId, text);
  await until('the message', () => got(session, text) === 1);
  return { taskId, agentId, session };
};

const openSession = (board: Board, taskId: TaskId): Promise<Agent> =>
  until('an open session', async () =>
    (await board.repos.agents.listByTasks([taskId])).find((s) => s.closedAt === null),
  );

const FULL = 'ran out of context before a proper handoff';
const LIMIT = 'reached its context limit, so this is its last turn';

it('reminds an agent at work at the threshold and each step, once, also across a restart', async () => {
  const two = await start();
  const { hub } = two;
  const { agentId } = await two.newChat(hub);
  const session = await working(hub, agentId, 'go');
  await grow(hub, agentId, session, 240_000);
  await quiet();
  expect(got(session, 'Automatic message')).toBe(0);
  await grow(hub, agentId, session, 260_000);
  await until('the reminder', () => got(session, 'about 260k tokens') === 1);
  await hub.restartHostOnly();
  await grow(hub, agentId, session, 280_000);
  await quiet();
  expect(got(session, 'Automatic message')).toBe(1);
  await grow(hub, agentId, session, 305_000);
  await until('the second reminder', () => got(session, 'about 305k tokens') === 1);

  const marks = await hub.repos.marks.listByAgent(agentId);
  const sources = marks.filter((m) => m.kind === 'user_message').map((m) => m.data['source']);
  expect(sources).toEqual(['user', { agentId }, { agentId }]);
});

it('reminds a task’s session only once the owner’s conversation with it has paused', async () => {
  const { hub } = await start();
  const asked = Date.now();
  const { agentId, session } = await taskAt(hub, 'What went wrong?');
  await grow(hub, agentId, session, 260_000);
  await until('the reminder', () => got(session, 'about 260k tokens') === 1);
  expect(Date.now() - asked).toBeGreaterThanOrEqual(OWNER_TALK_MS);
});

it('hands off a task’s session at the limit with a job running; held messages go to the next session', async () => {
  const { hub } = await start();
  const { taskId, agentId } = await newTask(hub);
  const session = await sessionWith(hub, 'Long work');
  session.context.maxTokens = 1_000_000;
  session.emit({ type: 'session', sessionId: crypto.randomUUID() });
  session.emit({ type: 'task', taskId: 'job-1', running: true });
  await grow(hub, agentId, session, 520_000);
  await until('the order to hand off', () => got(session, 'call the handoff tool now') === 1);
  await send(hub, agentId, 'first held');
  await send(hub, agentId, 'second held');
  session.endTurn();
  await until('the handoff request', () => got(session, LIMIT) === 1);
  await hub.restartHostOnly();
  await quiet();
  expect(got(session, LIMIT)).toBe(1);

  await callHandoff(session, 'Restart job-1.');
  session.endTurn();
  const next = await until('the next session', () =>
    hub.runtime.sessions.find((s) => s !== session && got(s, 'Restart job-1.') > 0),
  );
  await until('the held messages', () => got(next, 'second held') === 1);
  const texts = next.sent.join('\n');
  expect(texts).toContain('the last session reached its context limit');
  expect(texts.indexOf('first held')).toBeLessThan(texts.indexOf('second held'));
  expect(got(next, 'first held')).toBe(1);
  expect(got(session, 'held')).toBe(0);
  const sessions = await hub.repos.agents.listByTasks([taskId]);
  expect(sessions.map((s) => s.closedAt === null)).toEqual([false, true]);

  // A late message to the closed session follows it, and does not bring it back.
  await send(hub, agentId, 'late one');
  await until('the late message', () => got(next, 'late one') === 1);
  expect((await hub.repos.agents.findById(agentId))?.closedAt).not.toBeNull();
});

it('interrupts a turn that goes on past the limit, then asks for the handoff', async () => {
  const { hub } = await start();
  const { agentId } = await newTask(hub);
  const session = await sessionWith(hub, 'Long work');
  session.context.maxTokens = 1_000_000;
  session.emit({ type: 'session', sessionId: crypto.randomUUID() });
  await grow(hub, agentId, session, 550_000);
  await until('the order to hand off', () => got(session, 'call the handoff tool now') === 1);
  expect(session.interrupted).toBe(0);
  await grow(hub, agentId, session, 610_000);
  await until('the handoff request', () => got(session, LIMIT) === 1);
  expect(session.interrupted).toBe(1);
  // The handoff turn itself is left alone.
  await grow(hub, agentId, session, 620_000);
  await quiet();
  expect(session.interrupted).toBe(1);
});

it('gives a waiting prompt its time, then puts it in the handoff request', async () => {
  const { hub } = await start();
  const { agentId } = await newTask(hub);
  const session = await sessionWith(hub, 'Long work');
  session.context.maxTokens = 1_000_000;
  session.emit({ type: 'session', sessionId: crypto.randomUUID() });
  const answer = session.spec.canUseTool({
    toolName: 'Bash',
    input: { command: 'make release' },
    title: 'Run make release',
    reason: null,
    toolUseId: null,
    subagentId: null,
    signal: new AbortController().signal,
  });
  await statusIs(hub, agentId, 'awaiting_permission');
  await grow(hub, agentId, session, 510_000);
  await quiet();
  expect(session.interrupted).toBe(0);
  await until('the handoff request', () => got(session, LIMIT) === 1);
  expect(got(session, 'make release')).toBe(1);
  await expect(answer).resolves.toMatchObject({ behavior: 'deny' });
});

it('leaves a stopped chat over the limit alone until its next message, which opens a new chat', async () => {
  const two = await start();
  const { hub } = two;
  const { agentId } = await two.newChat(hub);
  const session = await working(hub, agentId, 'go');
  session.endTurn();
  await statusIs(hub, agentId, 'idle');
  await hub.repos.agents.updateContext(agentId, { usedTokens: 979_000, maxTokens: 1_000_000 });
  await quiet();
  expect(session.sent).toHaveLength(1);

  session.context.usedTokens = 980_000;
  await send(hub, agentId, 'and now this');
  await until('the handoff request', () => got(session, LIMIT) === 1);
  session.endTurn();
  const next = await sessionWith(hub, 'and now this');
  expect(next).not.toBe(session);
  expect(got(next, 'picked_up_chat')).toBe(1);
  await send(hub, agentId, 'one more');
  await until('the next message', () => got(next, 'one more') === 1);
  const chats = await hub.repos.agents.listChats(10);
  expect(chats.map((c) => c.parentAgentId).sort()).toEqual([agentId, null].sort());
});

it('takes the held message on in a new chat when the handoff turn fails', async () => {
  const two = await start();
  const { hub } = two;
  const { agentId } = await two.newChat(hub);
  const session = await working(hub, agentId, 'go');
  session.endTurn();
  await statusIs(hub, agentId, 'idle');
  // A small window: 160k of 200k tokens is over its limit.
  await hub.repos.agents.updateContext(agentId, { usedTokens: 160_000, maxTokens: 200_000 });
  session.context = { usedTokens: 160_000, maxTokens: 200_000 };
  await send(hub, agentId, 'do not lose me');
  await until('the handoff request', () => got(session, LIMIT) === 1);
  session.endTurn(true);
  const next = await sessionWith(hub, 'do not lose me');
  expect(next).not.toBe(session);
  expect(got(session, 'do not lose me')).toBe(0);
});

it('asks for no handoff after a turn the owner stopped, until the next message', async () => {
  const { hub } = await start();
  const { agentId } = await newTask(hub);
  const session = await sessionWith(hub, 'Long work');
  session.context.maxTokens = 1_000_000;
  session.emit({ type: 'session', sessionId: crypto.randomUUID() });
  await grow(hub, agentId, session, 520_000);
  await until('the order to hand off', () => got(session, 'call the handoff tool now') === 1);
  await hub.call('POST', `/api/agents/${agentId}/interrupt`, {}, 202);
  await statusIs(hub, agentId, 'idle');
  await quiet();
  expect(got(session, LIMIT)).toBe(0);
  await send(hub, agentId, 'do this instead');
  await until('the handoff request', () => got(session, LIMIT) === 1);
});

it('leaves the first turn of a new conversation alone, whatever the size of the one before', async () => {
  const two = await start();
  const { hub } = two;
  const { agentId } = await two.newChat(hub);
  const session = await working(hub, agentId, 'go');
  session.endTurn();
  await statusIs(hub, agentId, 'idle');
  await hub.repos.agents.updateContext(agentId, { usedTokens: 700_000, maxTokens: 1_000_000 });
  await hub.repos.agents.setFreshStart(
    agentId,
    { from: null, handOff: false },
    new Date().toISOString() as Timestamp,
  );
  await send(hub, agentId, 'continue');
  const next = await sessionWith(hub, 'continue');
  next.emit({ type: 'session', sessionId: crypto.randomUUID() });
  await quiet();
  expect(next.interrupted).toBe(0);
  expect(got(next, 'Automatic message')).toBe(0);
});

it('covers an agent on a linked machine, from sizes its host reads during the turn', async () => {
  const two = await start();
  const { hub, machine, machineId } = two;
  await machine.enterRunnerMode();
  await two.setMachineMode('runner');
  const { agentId, projectId } = await two.newChat(hub);
  await hub.database.db
    .updateTable('projects')
    .set({ machine_id: machineId })
    .where('id', '=', projectId)
    .execute();
  const session = await working(hub, agentId, 'go', machine);
  await grow(machine, agentId, session, 260_000);
  await until('the reminder', () => got(session, 'about 260k tokens') === 1);

  // Over the limit while the link is down: acted on once it is back.
  two.cutLink();
  await until('the link down', async () => !(await two.linkOnline()));
  await grow(machine, agentId, session, 530_000);
  await quiet();
  session.endTurn();
  await statusIs(machine, agentId, 'idle');
  expect(got(session, LIMIT)).toBe(0);
  two.restoreLink();
  await until('the handoff request', () => got(session, LIMIT) === 1, 30_000);
});

it('goes on in a new session when a turn no longer fits, once, with the messages it left', async () => {
  const { hub } = await start();
  const { taskId, agentId, session } = await taskAt(hub, 'do the export');
  // Its recorded size is small: the failure alone tells.
  session.emit({ type: 'task', taskId: 'job-1', running: true });
  await until('the job', async () => {
    return (await hub.repos.agents.findById(agentId))?.backgroundJobs === 1;
  });
  failTooLong(session);
  await send(hub, agentId, 'and the import');
  const next = await sessionWith(hub, 'and the import');
  await hub.restartHostOnly();
  await quiet();
  expect(next).not.toBe(session);
  const texts = next.sent.join('\n');
  expect(texts).toContain(FULL);
  expect(texts).toContain('Background jobs that were running');
  expect(texts.split('do the export')).toHaveLength(2);
  expect(texts.split('and the import')).toHaveLength(2);
  expect(texts.indexOf('do the export')).toBeLessThan(texts.indexOf('and the import'));

  const sessions = await hub.repos.agents.listByTasks([taskId]);
  expect(sessions.map((s) => s.closedAt === null)).toEqual([false, true]);
  const [old, now] = sessions;
  expect([now?.model, now?.effort, now?.account]).toEqual([old?.model, old?.effort, old?.account]);
  expect((await hub.repos.tasks.findById(taskId))?.stall).toBeNull();
  const journal = await hub.repos.taskEvents.listByTask(taskId, 100);
  expect(journal.filter((e) => e.payload['status'] === 'stalled')).toEqual([]);
  const notices = (await hub.repos.marks.listByAgent(agentId)).filter((m) => m.kind === 'notice');
  expect(notices.map((m) => m.data['text'])).toEqual([
    'This chat was full, so it continues in a new session.',
  ]);
});

it('stalls the task when the new session fails the same way before it finished a turn', async () => {
  const { hub } = await start();
  const { taskId, session } = await taskAt(hub, 'too much');
  failTooLong(session);
  const next = await until('the next session', () =>
    hub.runtime.sessions.find((s) => got(s, FULL) > 0),
  );
  failTooLong(next);
  await until('the stall', async () => {
    return (await hub.repos.tasks.findById(taskId))?.stall?.detail === 'Prompt is too long';
  });
  await quiet();
  expect(await hub.repos.agents.listByTasks([taskId])).toHaveLength(2);
  // A job wakes the full session once more: the task stays stalled.
  session.emit({ type: 'busy', busy: true });
  failTooLong(session);
  await quiet();
  expect((await hub.repos.tasks.findById(taskId))?.stall?.detail).toBe('Prompt is too long');
});

it('goes on in a new session when the failure ends the session without a turn result', async () => {
  const { hub } = await start();
  const { taskId, session } = await taskAt(hub, 'the last straw');
  session.hooks.onEnd(new Error('Claude Code returned an error result: Prompt is too long'));
  const next = await sessionWith(hub, FULL);
  expect(next.sent.join('\n').split('the last straw')).toHaveLength(2);
  await quiet();
  expect((await hub.repos.tasks.findById(taskId))?.stall).toBeNull();
});

it.each(['fails', 'ends without a handoff'])(
  'goes on in a new session when the handoff turn at the limit %s',
  async (how) => {
    const { hub } = await start();
    const { taskId, agentId, session } = await taskAt(hub, 'long one');
    await grow(hub, agentId, session, 520_000);
    await until('the order to hand off', () => got(session, 'call the handoff tool now') === 1);
    session.endTurn();
    await until('the handoff request', () => got(session, LIMIT) === 1);
    session.endTurn(how === 'fails');
    const next = await sessionWith(hub, FULL);
    expect(got(next, 'go on with the work the last session was doing')).toBe(1);
    expect((await openSession(hub, taskId)).parentAgentId).toBe(agentId);
    expect((await hub.repos.tasks.findById(taskId))?.stall).toBeNull();
    expect(got(session, LIMIT)).toBe(1);
  },
);

it('leaves a chat that was full before alone until its next message', async () => {
  const two = await start();
  const { hub } = two;
  const { agentId } = await two.newChat(hub);
  const session = await working(hub, agentId, 'go');
  session.endTurn();
  await statusIs(hub, agentId, 'idle');
  await send(hub, agentId, 'never answered');
  await until('the message', () => got(session, 'never answered') === 1);
  failTooLong(session);
  await statusIs(hub, agentId, 'error');
  await hub.repos.agents.updateContext(agentId, { usedTokens: 979_000, maxTokens: 1_000_000 });
  // As left by a release that knew nothing of full chats.
  await quiet();
  await hub.repos.handoffGuards.remove(agentId);
  await hub.restartHostOnly();
  await quiet();
  expect(hub.runtime.sessions).toHaveLength(1);

  await send(hub, agentId, 'are you there');
  const next = await sessionWith(hub, 'are you there');
  expect(next).not.toBe(session);
  expect(got(next, FULL)).toBe(1);
  expect(next.sent.join('\n').split('never answered')).toHaveLength(2);
  expect(got(session, LIMIT)).toBe(0);
});

it('continues a full chat of a linked machine at its next message', async () => {
  const two = await start();
  const { hub, machine, machineId } = two;
  await machine.enterRunnerMode();
  await two.setMachineMode('runner');
  const { agentId, projectId } = await two.newChat(hub);
  await hub.database.db
    .updateTable('projects')
    .set({ machine_id: machineId })
    .where('id', '=', projectId)
    .execute();
  const session = await working(hub, agentId, 'go', machine);
  session.endTurn();
  await statusIs(hub, agentId, 'idle');
  await send(hub, agentId, 'left behind');
  await until('the message', () => got(session, 'left behind') === 1);
  failTooLong(session);
  await statusIs(hub, agentId, 'error');
  await send(hub, agentId, 'next one');
  const next = await sessionWith(machine, 'next one');
  expect(next).not.toBe(session);
  expect(got(next, FULL)).toBe(1);
  expect(next.sent.join('\n').split('left behind')).toHaveLength(2);
});
