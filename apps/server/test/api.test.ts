import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { newAgentId, newItemId, newMessageId, newWorkspaceId } from '@modelboard/shared';
import type { BoardSnapshotResponse, WorkspaceResponse } from '@modelboard/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestApp } from './helpers.ts';
import { createAuthRecord, writeAuthFile } from '../src/auth/auth-file.ts';
import { buildTestApp } from './helpers.ts';

let t: TestApp;

beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.close();
});

const openWorkspace = async () => {
  const res = await request(t.app)
    .post('/api/workspaces')
    .send({ id: newWorkspaceId(), path: '~/proj' })
    .expect(201);
  const { workspace } = res.body as WorkspaceResponse;
  const board = await request(t.app).get(`/api/workspaces/${workspace.id}/board`).expect(200);
  return { workspace, snapshot: board.body as BoardSnapshotResponse };
};

/** Collects SSE `data:` payloads from a live server until `done` returns true. */
const readEvents = (server: Server, path: string) => {
  const { port } = server.address() as AddressInfo;
  const events: unknown[] = [];
  let headers: Record<string, unknown> = {};
  const ready = new Promise<() => void>((resolve, reject) => {
    const req = get({ port, path, headers: { 'Accept-Encoding': 'gzip' } }, (res) => {
      headers = res.headers;
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', (chunk: string) => {
        buffer += chunk;
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          if (block.startsWith('data: ')) events.push(JSON.parse(block.slice(6)));
        }
      });
      resolve(() => req.destroy());
    });
    req.on('error', reject);
  });
  return { ready, events, headers: () => headers };
};

const waitFor = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe('api', () => {
  it('opens a workspace, edits a note and streams the change', async () => {
    const { workspace, snapshot } = await openWorkspace();
    expect(snapshot).toMatchObject({ board: { workspaceId: workspace.id }, items: [], agents: [] });
    const again = await request(t.app)
      .post('/api/workspaces')
      .send({ id: newWorkspaceId(), path: `${t.home}/proj/` })
      .expect(200);
    expect(again.body).toMatchObject({ workspace: { id: workspace.id } });

    const server = t.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const stream = readEvents(server, `/api/workspaces/${workspace.id}/events`);
      const stop = await stream.ready;
      await waitFor(() => t.hub.subscriberCount(workspace.id) === 1);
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
      await waitFor(() => t.hub.subscriberCount(workspace.id) === 0);
      expect(t.hub.subscriberCount(workspace.id)).toBe(0);
    } finally {
      server.close();
    }
  });

  it('creates an agent with its window; runtime commands need the host', async () => {
    const { workspace } = await openWorkspace();
    const agentId = newAgentId();
    const body = { agentId, itemId: newItemId(), x: 0, y: 0, title: 'Helper' };
    const created = await request(t.app)
      .post(`/api/workspaces/${workspace.id}/agents`)
      .send(body)
      .expect(201);
    expect(created.body).toMatchObject({
      agent: { id: agentId, title: 'Helper', model: 'sonnet', account: null },
      item: { kind: 'agent', data: { agentId } },
    });
    await request(t.app).post(`/api/workspaces/${workspace.id}/agents`).send(body).expect(200);

    const res = await request(t.app)
      .post(`/api/agents/${agentId}/messages`)
      .send({ messageId: newMessageId(), text: 'hi' })
      .expect(503);
    expect(res.body).toMatchObject({ error: { code: 'host_unavailable' } });
    const models = await request(t.app).get('/api/models').expect(200);
    expect(models.body).toMatchObject({
      models: [{ id: 'sonnet' }, { id: 'opus' }, { id: 'haiku' }],
    });

    // Closing the window works with the host down; the agent record stays.
    await request(t.app)
      .delete(`/api/items/${body.itemId}`)
      .set('Content-Type', 'application/json')
      .expect(204);
    const after = await request(t.app).get(`/api/workspaces/${workspace.id}/board`).expect(200);
    expect(after.body).toMatchObject({ items: [], agents: [{ id: agentId }] });
  });

  it('keeps folder browsing inside home', async () => {
    const listing = await request(t.app).get('/api/fs/dirs').expect(200);
    expect(listing.body).toMatchObject({ path: t.home, parent: null, entries: [{ name: 'proj' }] });
    const res = await request(t.app).get('/api/fs/dirs').query({ path: '/etc' }).expect(403);
    expect(res.body).toMatchObject({ error: { code: 'forbidden' } });
    await request(t.app).get('/api/fs/dirs').query({ path: 'relative' }).expect(400);
  });

  it('guards the api with the password session', async () => {
    const guarded = await buildTestApp('password');
    try {
      const unset = await request(guarded.app).get('/api/workspaces').expect(503);
      expect(unset.body).toMatchObject({ error: { code: 'auth_not_configured' } });

      await writeAuthFile(guarded.authFile, await createAuthRecord('correct horse'));
      await request(guarded.app).get('/api/health').expect(200);
      const denied = await request(guarded.app).get('/api/workspaces').expect(401);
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
      await request(guarded.app).get('/api/workspaces').set('Cookie', session).expect(200);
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

  const res = await request(served.app).get('/w/abc/a/def').expect(200);

  expect(res.text).toBe('<title>app</title>');
  await served.close();
});
