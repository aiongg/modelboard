import { join } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import {
  BoardSnapshotResponse,
  ChatActivitySnapshot,
  EMPTY_USAGE,
  FALLBACK_MODELS,
  newAgentId,
  newItemId,
  newMessageId,
  newUploadId,
  newProjectId,
  Timestamp,
  UPLOAD_MAX_BYTES,
} from '@modelboard/shared';
import type {
  AgentId,
  AgentStatus,
  CreateAgentResponse,
  InternalMessageInput,
  ProjectResponse,
} from '@modelboard/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestApp } from './helpers.ts';
import { HostUnavailableError, type AgentHostClient } from '../src/agent-host/client.ts';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { createAuthRecord, writeAuthFile } from '../src/auth/auth-file.ts';
import { buildTestApp, readEvents, waitFor } from './helpers.ts';

let t: TestApp;

beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.close();
});

const openProject = async (path = '~/proj') => {
  const res = await request(t.app)
    .post('/api/projects')
    .send({ id: newProjectId(), path })
    .expect(201);
  const { project } = res.body as ProjectResponse;
  const board = await request(t.app).get(`/api/projects/${project.id}/board`).expect(200);
  return { project, snapshot: board.body as BoardSnapshotResponse };
};

describe('api', () => {
  it('answers on the routes projects had before they were called projects', async () => {
    const { project } = await openProject();
    const listed = await request(t.app).get('/api/workspaces').expect(200);
    expect(listed.body).toMatchObject({ projects: [{ id: project.id }] });
    await request(t.app).get(`/api/workspaces/${project.id}/board`).expect(200);
    await request(t.app).get('/api/workspacesx').expect(404);
  });

  it('opens a project, edits a note and streams the change', async () => {
    const { project, snapshot } = await openProject();
    expect(snapshot).toMatchObject({ board: { projectId: project.id }, items: [], agents: [] });
    const again = await request(t.app)
      .post('/api/projects')
      .send({ id: newProjectId(), path: `${t.home}/proj/` })
      .expect(200);
    expect(again.body).toMatchObject({ project: { id: project.id } });

    const server = t.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const stream = readEvents(server, `/api/projects/${project.id}/events`);
      const stop = await stream.ready;
      await waitFor(() => t.hub.subscriberCount(project.id) === 1);
      expect(stream.headers()).toMatchObject({
        'content-type': 'text/event-stream; charset=utf-8',
        'x-accel-buffering': 'no',
      });
      expect(stream.headers()['content-encoding']).toBeUndefined();

      const itemId = newItemId();
      await request(server)
        .post(`/api/boards/${snapshot.board.id}/items`)
        .send({ id: itemId, kind: 'note', x: 10, y: 20 })
        .expect(201);
      const patched = await request(server)
        .patch(`/api/items/${itemId}`)
        .send({ data: { text: 'hello' } })
        .expect(200);
      expect(patched.body).toMatchObject({ item: { data: { text: 'hello', color: 'yellow' } } });

      await waitFor(() => stream.events.length >= 2);
      expect(stream.events).toMatchObject([
        { type: 'board.item_upserted', item: { id: itemId } },
        { type: 'board.item_upserted', item: { id: itemId, data: { text: 'hello' } } },
      ]);
      stop();
      await waitFor(() => t.hub.subscriberCount(project.id) === 0);
      expect(t.hub.subscriberCount(project.id)).toBe(0);
    } finally {
      server.close();
    }
  });

  it('creates an agent without a board item; runtime commands need the host', async () => {
    const { project } = await openProject();
    const agentId = newAgentId();
    const body = { agentId, title: 'Helper' };
    const created = await request(t.app)
      .post(`/api/projects/${project.id}/agents`)
      .send(body)
      .expect(201);
    expect(created.body).toMatchObject({
      agent: { id: agentId, title: 'Helper', model: 'sonnet', account: null },
    });
    expect(created.body).not.toHaveProperty('item');
    await request(t.app).post(`/api/projects/${project.id}/agents`).send(body).expect(200);

    const res = await request(t.app)
      .post(`/api/agents/${agentId}/messages`)
      .send({ messageId: newMessageId(), text: 'hi' })
      .expect(503);
    expect(res.body).toMatchObject({ error: { code: 'host_unavailable' } });
    // A handoff request needs no text; a message does.
    const handoff = { messageId: newMessageId(), text: '', handoff: true };
    await request(t.app).post(`/api/agents/${agentId}/messages`).send(handoff).expect(503);
    await request(t.app)
      .post(`/api/agents/${agentId}/messages`)
      .send({ messageId: newMessageId(), text: '' })
      .expect(400);
    const entries = await request(t.app).get(`/api/agents/${agentId}/entries?after=0`).expect(503);
    expect(entries.body).toMatchObject({ error: { code: 'host_unavailable' } });
    await request(t.app).get(`/api/agents/${newAgentId()}/entries`).expect(404);
    const models = await request(t.app).get('/api/models').expect(200);
    expect(models.body).toMatchObject({
      models: [{ id: 'sonnet' }, { id: 'opus' }, { id: 'haiku' }],
    });

    const after = await request(t.app).get(`/api/projects/${project.id}/board`).expect(200);
    expect(after.body).toMatchObject({ items: [], agents: [{ id: agentId }] });
  });

  it('closes a chat and stops its agent, however often retried; a message reopens it', async () => {
    const stopped: AgentId[] = [];
    const host: AgentHostClient = Object.assign(new UnavailableAgentHostClient(FALLBACK_MODELS), {
      stop: (agentId: AgentId) => {
        stopped.push(agentId);
        return Promise.resolve();
      },
      sendMessage: () => Promise.resolve(),
    });
    await t.close();
    t = await buildTestApp('disabled', undefined, host);
    const { project } = await openProject();
    const agentId = newAgentId();
    await request(t.app).post(`/api/projects/${project.id}/agents`).send({ agentId }).expect(201);
    const close = (id: AgentId) => request(t.app).post(`/api/agents/${id}/close`).send({});
    const first = await close(agentId).expect(200);
    const again = await close(agentId).expect(200);
    expect(first.body).toMatchObject({ agent: { id: agentId } });
    expect((first.body as { agent: { closedAt: unknown } }).agent.closedAt).toBeTypeOf('string');
    expect(again.body).toEqual(first.body);
    expect(stopped).toEqual([agentId, agentId]);
    await close(newAgentId()).expect(404);

    await request(t.app)
      .post(`/api/agents/${agentId}/messages`)
      .send({ messageId: newMessageId(), text: 'back' })
      .expect(202);
    expect(await t.repos.agents.findById(agentId)).toMatchObject({ closedAt: null });
  });

  it('starts a pickup chat only when the user continues, with the old chat once', async () => {
    const sent: { agentId: string; input: InternalMessageInput }[] = [];
    let hostDown = false;
    const host: AgentHostClient = Object.assign(new UnavailableAgentHostClient(FALLBACK_MODELS), {
      sendMessage: (agentId: AgentId, input: InternalMessageInput) => {
        if (hostDown) return Promise.reject(new HostUnavailableError());
        sent.push({ agentId, input });
        return Promise.resolve();
      },
    });
    await t.close();
    t = await buildTestApp('disabled', undefined, host);
    const { project } = await openProject();
    const from = { agentId: newAgentId(), title: 'Helper' };
    await request(t.app).post(`/api/projects/${project.id}/agents`).send(from).expect(201);
    const pickup = { agentId: newAgentId() };
    await request(t.app).post(`/api/agents/${from.agentId}/pickup`).send(pickup).expect(201);
    await request(t.app).post(`/api/agents/${from.agentId}/pickup`).send(pickup).expect(200);
    const waiting = async () => {
      const res = await request(t.app).get(`/api/projects/${project.id}/board`).expect(200);
      const snapshot = BoardSnapshotResponse.parse(res.body);
      return snapshot.agents.find((a) => a.id === pickup.agentId)?.pendingPickup;
    };
    expect(await waiting()).toEqual({
      agentId: from.agentId,
      itemId: null,
      title: 'Helper',
      fork: false,
    });
    expect(sent).toEqual([]);

    // Continue: an empty first message carries the old chat; a host that is down keeps it waiting.
    const message = { messageId: newMessageId(), text: '', continuePickup: true };
    const path = `/api/agents/${pickup.agentId}/messages`;
    hostDown = true;
    await request(t.app).post(path).send(message).expect(503);
    expect(await waiting()).not.toBeNull();
    hostDown = false;
    await request(t.app).post(path).send(message).expect(202);
    await request(t.app).post(path).send(message).expect(202);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.input).toMatchObject({
      messageId: message.messageId,
      text: '',
      pickup: { agentId: from.agentId, title: 'Helper' },
    });
    expect(await waiting()).toBeNull();

    // Later messages go without it.
    await request(t.app).post(path).send({ messageId: newMessageId(), text: 'more' }).expect(202);
    expect(sent[1]?.input.pickup).toBeUndefined();
  });

  it('opens a pickup chat once, however often the request is retried', async () => {
    const { project } = await openProject();
    const from = { agentId: newAgentId(), title: 'Helper' };
    await request(t.app).post(`/api/projects/${project.id}/agents`).send(from).expect(201);
    // A pickup saved by an earlier release's client sends its message at once.
    const pickup = {
      agentId: newAgentId(),
      messageId: newMessageId(),
      text: '',
    };
    // The new chat is stored before its message reaches the host, which is down here.
    for (let i = 0; i < 2; i++) {
      await request(t.app).post(`/api/agents/${from.agentId}/pickup`).send(pickup).expect(503);
    }
    const board = await request(t.app).get(`/api/projects/${project.id}/board`).expect(200);
    const snapshot = BoardSnapshotResponse.parse(board.body);
    expect(snapshot.items).toHaveLength(0);
    expect(snapshot.agents.map((a) => [a.id, a.title, a.parentAgentId])).toEqual(
      expect.arrayContaining([[pickup.agentId, 'Helper (cont.)', from.agentId]]),
    );
    expect(snapshot.agents).toHaveLength(2);
  });

  it('streams chat activity across projects, without chats that never had a turn', async () => {
    const { project: first } = await openProject();
    mkdirSync(join(t.home, 'other'));
    const res = await request(t.app)
      .post('/api/projects')
      .send({ id: newProjectId(), path: '~/other' })
      .expect(201);
    const second = (res.body as ProjectResponse).project;
    const addAgent = async (
      projectId: string,
      title: string,
      status: AgentStatus,
      lastActivityAt: string | null,
    ) => {
      const body = { agentId: newAgentId(), title };
      const created = await request(t.app)
        .post(`/api/projects/${projectId}/agents`)
        .send(body)
        .expect(201);
      const runtime = {
        claudeSessionId: null,
        status,
        turnStartedAt: lastActivityAt === null ? null : Timestamp.parse(lastActivityAt),
        backgroundJobs: 0,
        backgroundTasks: [],
        waitingPrompts: 0,
        lastActivityAt: lastActivityAt === null ? null : Timestamp.parse(lastActivityAt),
        usage: EMPTY_USAGE,
        context: null,
        handoff: null,
      };
      await t.repos.agents.updateRuntime(
        body.agentId,
        runtime,
        Timestamp.parse(new Date().toISOString()),
      );
      const { agent } = created.body as CreateAgentResponse;
      return { ...body, agent: { ...agent, ...runtime } };
    };
    const done = await addAgent(first.id, 'Done', 'idle', '2026-01-01T00:00:00.000Z');
    const fresh = await addAgent(first.id, 'Fresh', 'idle', null);
    await addAgent(second.id, 'Working', 'running', '2026-01-02T00:00:00.000Z');
    await addAgent(second.id, 'Asking', 'awaiting_permission', '2026-01-04T00:00:00.000Z');

    const server = t.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const stream = readEvents(server, '/api/chats/activity');
      const stop = await stream.ready;
      await waitFor(() => stream.events.length >= 1);
      const chats = (n: number) =>
        ChatActivitySnapshot.parse(stream.events[n])
          .chats.map((c) => [c.title, c.projectId, c.status])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(chats(0)).toEqual([
        ['Asking', second.id, 'awaiting_permission'],
        ['Done', first.id, 'idle'],
        ['Working', second.id, 'running'],
      ]);

      // The host writes the runtime and publishes the agent; the feed reads again.
      const failed = { ...fresh.agent, status: 'error' as const };
      await t.repos.agents.updateRuntime(
        fresh.agentId,
        failed,
        Timestamp.parse(new Date().toISOString()),
      );
      t.hub.publish(first.id, { type: 'agent.upserted', agent: failed });
      await waitFor(() => stream.events.length >= 2);
      expect(chats(1)).toEqual([
        ['Asking', second.id, 'awaiting_permission'],
        ['Done', first.id, 'idle'],
        ['Fresh', first.id, 'error'],
        ['Working', second.id, 'running'],
      ]);

      // A change that leaves the snapshot as it was sends nothing.
      t.hub.publish(first.id, { type: 'agent.upserted', agent: done.agent });
      await new Promise((r) => setTimeout(r, 50));
      expect(stream.events).toHaveLength(2);
      stop();
    } finally {
      server.close();
    }
  });

  it('validates GitHub queries and returns GitHub failures as a message', async () => {
    const project = await openProject();
    const base = `/api/projects/${project.project.id}/github/items`;
    await request(t.app).get(`${base}?repo=nope&numbers=1`).expect(400);
    await request(t.app).get(`${base}?repo=a/b&numbers=0`).expect(400);
    await request(t.app)
      .get(`/api/projects/${newProjectId()}/github/items?repo=a/b&numbers=1`)
      .expect(404);
    const res = await request(t.app).get(`${base}?repo=a/b&numbers=1,2`).expect(200);
    expect(res.body).toEqual({ ok: false, message: 'GitHub is not available here' });
  });

  it('serves the mockup frame with its own policy: inline scripts, no network, sandboxed', async () => {
    const res = await request(t.app).get('/api/mockup-frame').expect(200);
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("script-src 'unsafe-inline'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain('sandbox allow-scripts');
    expect(res.text).toContain('mockupFrameReady');
  });

  it('keeps folder browsing inside home', async () => {
    const listing = await request(t.app).get('/api/fs/dirs').expect(200);
    expect(listing.body).toMatchObject({ path: t.home, parent: null, entries: [{ name: 'proj' }] });
    const res = await request(t.app).get('/api/fs/dirs').query({ path: '/etc' }).expect(403);
    expect(res.body).toMatchObject({ error: { code: 'forbidden' } });
    await request(t.app).get('/api/fs/dirs').query({ path: 'relative' }).expect(400);
  });

  it('serves project files read-only, inside the project folder', async () => {
    const { project } = await openProject();
    writeFileSync(join(t.home, 'proj', 'a.ts'), 'const a = 1;\n');
    writeFileSync(join(t.home, 'proj', 'shot.png'), 'png bytes');
    symlinkSync(join(t.home, 'proj'), join(t.home, 'proj', 'loop'));
    symlinkSync(t.home, join(t.home, 'proj', 'up'));
    const files = `/api/projects/${project.id}/files`;
    const list = await request(t.app).get(`${files}/list`).expect(200);
    expect(list.body).toEqual({
      entries: [
        { name: 'loop', kind: 'dir' },
        { name: 'a.ts', kind: 'file', size: 13 },
        { name: 'shot.png', kind: 'file', size: 9 },
      ],
    });
    const content = await request(t.app).get(`${files}/content`).query({ path: 'loop/a.ts' });
    expect(content.body).toMatchObject({ kind: 'text', language: 'typescript', size: 13 });
    const stat = await request(t.app).get(`${files}/stat`).query({ path: 'a.ts' }).expect(200);
    expect(stat.body).toMatchObject({ kind: 'file', size: 13 });
    const raw = await request(t.app).get(`${files}/raw`).query({ path: 'shot.png' }).expect(200);
    expect(raw.headers['content-type']).toBe('image/png');
    expect(raw.headers['x-content-type-options']).toBe('nosniff');
    await request(t.app).get(`${files}/raw`).query({ path: 'loop/a.ts' }).expect(400);
    const download = await request(t.app)
      .get(`${files}/raw`)
      .query({ path: 'loop/a.ts', download: '1' })
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          done(null, Buffer.concat(chunks));
        });
      })
      .expect(200);
    expect((download.body as Buffer).toString()).toBe('const a = 1;\n');
    expect(download.headers['content-type']).toBe('application/octet-stream');
    expect(download.headers['content-disposition']).toBe(
      `attachment; filename="a.ts"; filename*=UTF-8''a.ts`,
    );
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    await request(t.app).get(`${files}/raw`).query({ path: 'loop', download: '1' }).expect(400);
    const all = await request(t.app).get(`${files}/all`).expect(200);
    expect(all.body).toEqual({ paths: ['a.ts', 'shot.png'], truncated: false });
    await request(t.app).get(`${files}/content`).query({ path: '../x' }).expect(400);
    await request(t.app).get(`${files}/list`).query({ path: 'up' }).expect(403);
    await request(t.app).get(`${files}/content`).query({ path: 'nope.ts' }).expect(404);
  });

  it('validates text search queries', async () => {
    const { project } = await openProject();
    const search = `/api/projects/${project.id}/files/search`;
    await request(t.app).get(search).expect(400);
    await request(t.app).get(search).query({ q: '' }).expect(400);
    await request(t.app)
      .get(search)
      .query({ q: 'x'.repeat(501) })
      .expect(400);
    await request(t.app).get(search).query({ q: 'a', case: 'maybe' }).expect(400);
    await request(t.app).get(`/api/projects/not-a-uuid/files/search`).query({ q: 'a' }).expect(400);
  });

  it('stores uploads once each, git-ignored, inside the project folder', async () => {
    const { project } = await openProject();
    const proj = join(t.home, 'proj');
    const id = newUploadId();
    const put = (uploadId: string, name: string, body: Buffer, ws = project.id) =>
      request(t.app)
        .put(`/api/projects/${ws}/uploads/${uploadId}`)
        .query({ name })
        .set('Content-Type', 'application/octet-stream')
        .send(body);

    const first = await put(id, '../../evil/.Shot 1?.png', Buffer.from('one')).expect(200);
    const { path } = first.body as { path: string };
    expect(path).toBe(`.modelboard/uploads/${id}/Shot 1_.png`);
    expect(readFileSync(join(proj, path), 'utf8')).toBe('one');
    expect(readFileSync(join(proj, '.modelboard', '.gitignore'), 'utf8')).toBe('*\n');
    // A retry answers the same path and never replaces the file.
    const again = await put(id, '../../evil/.Shot 1?.png', Buffer.from('two')).expect(200);
    expect(again.body).toEqual(first.body);
    expect(readFileSync(join(proj, path), 'utf8')).toBe('one');
    expect(readdirSync(join(proj, '.modelboard', 'uploads', id))).toEqual(['Shot 1_.png']);

    await put(newUploadId(), 'big.bin', Buffer.alloc(UPLOAD_MAX_BYTES + 1)).expect(413);
    await put('not-a-uuid', 'a.txt', Buffer.from('x')).expect(400);
    await request(t.app)
      .put(`/api/projects/${project.id}/uploads/${newUploadId()}`)
      .query({ name: 'a.txt' })
      .set('Content-Type', 'text/plain')
      .send('x')
      .expect(400);

    // A project whose uploads folder leads outside it gets nothing written there.
    const other = join(t.home, 'other');
    mkdirSync(join(other, '.modelboard'), { recursive: true });
    symlinkSync(t.home, join(other, '.modelboard', 'uploads'));
    const { project: linked } = await openProject('~/other');
    await put(newUploadId(), 'x.txt', Buffer.from('x'), linked.id).expect(403);
  });

  it('guards the api with the password session', async () => {
    const guarded = await buildTestApp('password');
    try {
      const unset = await request(guarded.app).get('/api/projects').expect(503);
      expect(unset.body).toMatchObject({ error: { code: 'auth_not_configured' } });

      await writeAuthFile(guarded.authFile, await createAuthRecord('correct horse'));
      await request(guarded.app).get('/api/health').expect(200);
      const denied = await request(guarded.app).get('/api/projects').expect(401);
      expect(denied.body).toMatchObject({ error: { code: 'unauthenticated' } });
      await request(guarded.app)
        .post('/api/auth/login')
        .send({ password: 'wrong one' })
        .expect(401);
      // Form posts are refused before any route runs.
      await request(guarded.app)
        .post('/api/auth/login')
        .type('form')
        .send('password=x')
        .expect(400);

      const login = await request(guarded.app)
        .post('/api/auth/login')
        .send({ password: 'correct horse' })
        .expect(204);
      const cookie = login.headers['set-cookie']?.[0] ?? '';
      expect(cookie).toMatch(
        /^mb_session=[^;]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Strict$/,
      );
      const session = cookie.split(';')[0] ?? '';
      await request(guarded.app).get('/api/projects').set('Cookie', session).expect(200);
      const status = await request(guarded.app).get('/api/auth/status').set('Cookie', session);
      expect(status.body).toEqual({ configured: true, authenticated: true });
    } finally {
      await guarded.close();
    }
  });
});

it('serves the app on deep links when it is installed under a dot folder', async () => {
  const dir = join(t.home, '.local', 'web');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<title>app</title>');
  const served = await buildTestApp('disabled', dir);

  const res = await request(served.app).get('/p/abc/a/def').expect(200);

  expect(res.text).toBe('<title>app</title>');
  await served.close();
});
