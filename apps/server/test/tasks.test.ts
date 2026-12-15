import {
  FALLBACK_MODELS,
  newAgentId,
  newItemId,
  newMessageId,
  newProjectId,
  newAskId,
  newTaskId,
  TaskFeedMessage,
} from '@modelboard/shared';
import { NotFoundError } from '@modelboard/core';
import type {
  AgentId,
  AgentResponse,
  Ask,
  AskId,
  AskResponse,
  InternalMessageInput,
  InternalPermissionInput,
  PermissionRequestId,
  StartTaskSessionResponse,
  BoardSlotsResponse,
  CreateTaskResponse,
  ListTasksResponse,
  ProjectResponse,
  TaskDetailResponse,
  TaskResponse,
} from '@modelboard/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentHostClient } from '../src/agent-host/client.ts';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import type { TestApp } from './helpers.ts';
import { upstreamPath } from '../src/http/machines.ts';
import { buildTestApp, readEvents, waitFor } from './helpers.ts';

let t: TestApp;

beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.close();
});

const openProject = async () => {
  const res = await request(t.app)
    .post('/api/projects')
    .send({ id: newProjectId(), path: '~/proj' })
    .expect(201);
  return (res.body as ProjectResponse).project;
};

describe('tasks api', () => {
  it('creates a task with its brief, and a retry returns the same task', async () => {
    const project = await openProject();
    expect(project.key).toBe('PR');
    const input = {
      id: newTaskId(),
      title: 'Fix the login',
      brief: '# Login\nIt fails.',
      briefItemId: newItemId(),
    };
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send(input)
      .expect(201);
    const { task, brief } = created.body as CreateTaskResponse;
    expect(task).toMatchObject({
      number: 1,
      title: 'Fix the login',
      lifecycle: 'open',
      createdBy: 'owner',
    });
    expect(brief).toMatchObject({ id: input.briefItemId, kind: 'note', taskId: task.id });

    const again = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send(input)
      .expect(200);
    expect((again.body as CreateTaskResponse).task).toEqual(task);

    const listed = await request(t.app).get(`/api/projects/${project.id}/tasks`).expect(200);
    expect((listed.body as ListTasksResponse).tasks.map((x) => x.id)).toEqual([task.id]);

    const detail = await request(t.app).get(`/api/tasks/${task.id}`).expect(200);
    const body = detail.body as TaskDetailResponse;
    expect(body.cards.map((c) => c.id)).toEqual([input.briefItemId]);
    expect(body.journal.map((e) => e.type)).toEqual(['created']);
  });

  it('closes, retries the close, reopens, and keeps the board in step', async () => {
    const project = await openProject();
    const id = newTaskId();
    await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id, title: 'A' })
      .expect(201);
    const ref = { kind: 'task', id, machine: null };

    const placed = await request(t.app)
      .post('/api/board/slots/place')
      .send({ ref, index: 2 })
      .expect(200);
    expect((placed.body as BoardSlotsResponse).slots).toEqual([{ index: 2, ref }]);
    await request(t.app).post('/api/board/slots/place').send({ ref, index: 2 }).expect(200);

    const close = { outcome: 'dropped', summary: 'Not needed' };
    const closed = await request(t.app).post(`/api/tasks/${id}/close`).send(close).expect(200);
    expect((closed.body as TaskResponse).task).toMatchObject({
      lifecycle: 'dropped',
      closedBy: 'owner',
    });
    await request(t.app).post(`/api/tasks/${id}/close`).send(close).expect(200);
    await request(t.app).post(`/api/tasks/${id}/close`).send({ outcome: 'done' }).expect(409);

    const slots = await request(t.app).get('/api/board/slots').expect(200);
    expect((slots.body as BoardSlotsResponse).slots).toEqual([]);

    const reopened = await request(t.app)
      .post(`/api/tasks/${id}/reopen`)
      .send({ comment: 'Needed after all' })
      .expect(200);
    expect((reopened.body as TaskResponse).task).toMatchObject({
      lifecycle: 'open',
      closedBy: null,
    });
  });

  it('rejects a dependency loop', async () => {
    const project = await openProject();
    const a = newTaskId();
    const b = newTaskId();
    await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: a, title: 'A' })
      .expect(201);
    await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: b, title: 'B', dependsOn: [a] })
      .expect(201);
    await request(t.app)
      .put(`/api/tasks/${a}/dependencies`)
      .send({ dependsOn: [b] })
      .expect(409);
    await request(t.app)
      .put(`/api/tasks/${b}/dependencies`)
      .send({ dependsOn: [a] })
      .expect(200);
  });

  it('streams the tasks of every project as a snapshot, then their changes', async () => {
    const project = await openProject();
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: newTaskId(), title: 'Fix the login', brief: 'It fails.' })
      .expect(201);
    const { task } = created.body as CreateTaskResponse;

    const server = t.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const stream = readEvents(server, '/api/tasks/feed');
      const stop = await stream.ready;
      await waitFor(() => stream.events.length >= 1);
      const snapshot = TaskFeedMessage.parse(stream.events[0]);
      expect(snapshot).toMatchObject({
        type: 'snapshot',
        tasks: [{ id: task.id }],
        briefs: [{ taskId: task.id, text: 'It fails.' }],
        chats: [],
      });

      await request(server).patch(`/api/tasks/${task.id}`).send({ title: 'Renamed' }).expect(200);
      await waitFor(() => stream.events.length >= 2);
      expect(TaskFeedMessage.parse(stream.events[1])).toMatchObject({
        type: 'task.upserted',
        task: { id: task.id, title: 'Renamed' },
      });
      stop();
    } finally {
      server.close();
    }

    await request(t.app)
      .post(`/api/tasks/${task.id}/close`)
      .send({ outcome: 'dropped' })
      .expect(200);
    const closed = await request(t.app).get('/api/tasks/closed').expect(200);
    expect((closed.body as { tasks: { id: string }[] }).tasks.map((x) => x.id)).toEqual([task.id]);
  });

  it('passes task and ask routes through to machines', () => {
    for (const path of [
      '/tasks/feed',
      '/projects/p/tasks',
      '/tasks/t/close',
      '/asks/a/answer',
      '/board/slots',
    ]) {
      expect(upstreamPath(path)).toBe(`/api${path}`);
    }
  });
  it('starts a chat with the task packet; a retry sends it again, a second chat starts beside it', async () => {
    const sent: { agentId: string; input: InternalMessageInput }[] = [];
    const host: AgentHostClient = Object.assign(new UnavailableAgentHostClient(FALLBACK_MODELS), {
      sendMessage: (agentId: AgentId, input: InternalMessageInput) => {
        sent.push({ agentId, input });
        return Promise.resolve();
      },
    });
    await t.close();
    t = await buildTestApp('disabled', undefined, host);
    const project = await openProject();
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: newTaskId(), title: 'Fix the login', brief: 'It fails.' })
      .expect(201);
    const { task } = created.body as CreateTaskResponse;
    const start = {
      sessionId: newAgentId(),
      itemId: newItemId(),
      messageId: newMessageId(),
      role: 'implementer',
    };
    const res = await request(t.app).post(`/api/tasks/${task.id}/sessions`).send(start).expect(201);
    const { agent } = res.body as StartTaskSessionResponse;
    expect(agent).toMatchObject({ id: start.sessionId, taskId: task.id, role: 'implementer' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      agentId: start.sessionId,
      input: { messageId: start.messageId, source: 'user' },
    });
    expect(sent[0]?.input.text).toContain('It fails.');

    await request(t.app).post(`/api/tasks/${task.id}/sessions`).send(start).expect(200);
    expect(sent[1]?.input.messageId).toBe(start.messageId);
    // The owner starts another chat beside the first.
    await request(t.app)
      .post(`/api/tasks/${task.id}/sessions`)
      .send({ ...start, sessionId: newAgentId(), messageId: newMessageId(), itemId: newItemId() })
      .expect(201);
    const detail = (await request(t.app).get(`/api/tasks/${task.id}`).expect(200))
      .body as TaskDetailResponse;
    expect(detail.sessions).toHaveLength(2);
    expect(detail.journal.map((e) => e.type)).toContain('session_started');
  });

  it('an answer to an ask settles the permission request it stands for', async () => {
    const decided: { agentId: string; requestId: string; input: InternalPermissionInput }[] = [];
    const host: AgentHostClient = Object.assign(new UnavailableAgentHostClient(FALLBACK_MODELS), {
      sendMessage: () => Promise.resolve(),
      decidePermission: (
        agentId: AgentId,
        requestId: PermissionRequestId,
        input: InternalPermissionInput,
      ) => {
        decided.push({ agentId, requestId, input });
        // The second request is no longer waiting.
        return decided.length > 1
          ? Promise.reject(new NotFoundError('permission request', requestId))
          : Promise.resolve();
      },
    });
    await t.close();
    t = await buildTestApp('disabled', undefined, host);
    const project = await openProject();
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: newTaskId(), title: 'Clean up' })
      .expect(201);
    const { task } = created.body as CreateTaskResponse;
    const sessionId = newAgentId();
    await request(t.app)
      .post(`/api/tasks/${task.id}/sessions`)
      .send({ sessionId, itemId: newItemId(), messageId: newMessageId() })
      .expect(201);
    const ask = (id: AskId): Ask => ({
      id,
      taskId: task.id,
      sessionId,
      kind: 'approval',
      text: 'Run rm?',
      options: [
        { id: 'allow', label: 'Allow', consequence: null },
        { id: 'deny', label: 'Deny', consequence: null },
      ],
      defaultOptionId: null,
      blocking: true,
      whileWaiting: null,
      audience: 'owner',
      answer: null,
      answeredBy: null,
      answeredAt: null,
      escalation: null,
      createdAt: task.createdAt,
      updatedAt: task.createdAt,
    });
    const first = newAskId();
    const second = newAskId();
    await t.repos.asks.insert(ask(first));
    await t.repos.asks.insert(ask(second));

    await request(t.app)
      .post(`/api/asks/${first}/answer`)
      .send({ optionId: 'deny', text: 'Not now' })
      .expect(200);
    expect(decided[0]).toEqual({
      agentId: sessionId,
      requestId: first,
      input: {
        decision: 'deny',
        message: 'Not now',
        fromAsk: true,
        answer: { optionId: 'deny', text: 'Not now' },
      },
    });
    const res = await request(t.app)
      .post(`/api/asks/${second}/answer`)
      .send({ optionId: 'allow', text: '' })
      .expect(200);
    expect((res.body as AskResponse).ask.answer).toEqual({ optionId: 'allow', text: '' });
    expect(decided[1]?.input).toEqual({
      decision: 'allow',
      fromAsk: true,
      answer: { optionId: 'allow', text: '' },
    });
  });
});

describe('search api', () => {
  it('returns ranked hits, scoped by project, and rejects an empty query', async () => {
    const project = await openProject();
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: newTaskId(), title: 'Fix the login', brief: 'cookie', briefItemId: newItemId() })
      .expect(201);
    const { task } = created.body as CreateTaskResponse;
    const found = await request(t.app).get('/api/search').query({ q: 'logi' }).expect(200);
    expect(found.body).toEqual({
      hits: [
        expect.objectContaining({ kind: 'task', id: task.id, taskId: task.id, title: task.title }),
      ],
    });
    const other = await request(t.app)
      .get('/api/search')
      .query({ q: 'cookie', project: newProjectId() })
      .expect(200);
    expect(other.body).toEqual({ hits: [] });
    await request(t.app).get('/api/search').query({ q: ' ' }).expect(400);
  });

  it('sends the owner’s first message after the packet', async () => {
    const sent: InternalMessageInput[] = [];
    const host: AgentHostClient = Object.assign(new UnavailableAgentHostClient(FALLBACK_MODELS), {
      sendMessage: (_agentId: AgentId, input: InternalMessageInput) => {
        sent.push(input);
        return Promise.resolve();
      },
    });
    await t.close();
    t = await buildTestApp('disabled', undefined, host);
    const project = await openProject();
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: newTaskId(), title: 'Fix the login' })
      .expect(201);
    const { task } = created.body as CreateTaskResponse;
    const message = { id: newMessageId(), text: 'Start with the cookie.' };
    await request(t.app)
      .post(`/api/tasks/${task.id}/sessions`)
      .send({ sessionId: newAgentId(), itemId: newItemId(), messageId: newMessageId(), message })
      .expect(201);
    expect(sent.map((m) => m.messageId)).toEqual([expect.any(String), message.id]);
    expect(sent[1]).toMatchObject({ text: message.text, source: 'user' });
  });

  it('makes a chat the session of a new task; adopting again changes nothing', async () => {
    const project = await openProject();
    const agentId = newAgentId();
    await request(t.app)
      .post(`/api/projects/${project.id}/agents`)
      .send({ agentId, title: 'Login bug' })
      .expect(201);
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/tasks`)
      .send({ id: newTaskId(), title: 'Login bug' })
      .expect(201);
    const { task } = created.body as CreateTaskResponse;
    const res = await request(t.app)
      .post(`/api/tasks/${task.id}/adopt`)
      .send({ agentId })
      .expect(200);
    expect((res.body as AgentResponse).agent).toMatchObject({ id: agentId, taskId: task.id });
    await request(t.app).post(`/api/tasks/${task.id}/adopt`).send({ agentId }).expect(200);
    const detail = await request(t.app).get(`/api/tasks/${task.id}`).expect(200);
    const { sessions, journal } = detail.body as TaskDetailResponse;
    expect(sessions.map((s) => s.id)).toEqual([agentId]);
    expect(journal.filter((e) => e.type === 'session_started')).toMatchObject([{ actor: 'owner' }]);
  });
});
