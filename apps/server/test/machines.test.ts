import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { newItemId, newUploadId, newWorkspaceId } from '@modelboard/shared';
import type { BoardSnapshotResponse, WorkspaceResponse } from '@modelboard/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAuthRecord, writeAuthFile } from '../src/auth/auth-file.ts';
import { writeMachineToken } from '../src/auth/machine-token.ts';
import type { TestApp } from './helpers.ts';
import { buildTestApp, readEvents, waitFor } from './helpers.ts';

/** A machine reached over a unix socket (as through an ssh tunnel) and the hub in front of it. */
let machine: TestApp;
let hub: TestApp;
let machineServer: Server;
let hubServer: Server;
let token: string;
let session: string;

beforeEach(async () => {
  // The machine has a token and no password: it takes token requests only.
  machine = await buildTestApp('password');
  await writeMachineToken(machine.tokenFile);
  token = (await readFile(machine.tokenFile, 'utf8')).trim();
  const socket = join(machine.home, 'm.sock');
  machineServer = machine.app.listen(socket);
  await new Promise((resolve) => machineServer.once('listening', resolve));

  hub = await buildTestApp('password');
  mkdirSync(dirname(hub.machinesFile), { recursive: true });
  writeFileSync(
    hub.machinesFile,
    JSON.stringify([
      { id: 'mac', name: 'Mac', socket, token },
      { id: 'gone', name: 'Gone', socket: join(hub.home, 'gone.sock'), token },
    ]),
    { mode: 0o600 },
  );
  await writeAuthFile(hub.authFile, await createAuthRecord('correct horse'));
  const login = await request(hub.app)
    .post('/api/auth/login')
    .send({ password: 'correct horse' })
    .expect(204);
  session = (login.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
  hubServer = hub.app.listen(0, '127.0.0.1');
  await new Promise((resolve) => hubServer.once('listening', resolve));
});
afterEach(async () => {
  hubServer.closeAllConnections();
  machineServer.closeAllConnections();
  await new Promise((resolve) => hubServer.close(resolve));
  await new Promise((resolve) => machineServer.close(resolve));
  await hub.close();
  await machine.close();
});

describe('machines', () => {
  it('lets the hub in with the machine token, and never further on', async () => {
    const res = await request(machine.app).get('/api/workspaces').expect(503);
    expect(res.body).toMatchObject({ error: { code: 'auth_not_configured' } });
    await request(machine.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${'0'.repeat(64)}`)
      .expect(401);
    await request(machine.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    // A token request reaches neither the machine list nor another pass-through.
    await request(machine.app)
      .get('/api/machines')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    await request(hub.app).get('/api/machines').expect(401);
  });

  it('passes requests, uploads, downloads and event streams through to a machine', async () => {
    const list = await request(hubServer).get('/api/machines').set('Cookie', session).expect(200);
    expect(list.body).toEqual({
      machines: [
        { id: 'mac', name: 'Mac', online: true },
        { id: 'gone', name: 'Gone', online: false },
      ],
    });

    const via = (path: string) => `/api/machines/mac/${path}`;
    const created = await request(hubServer)
      .post(via('workspaces'))
      .set('Cookie', session)
      .send({ id: newWorkspaceId(), path: '~/proj' })
      .expect(201);
    const { workspace } = created.body as WorkspaceResponse;
    expect(await machine.repos.workspaces.findById(workspace.id)).toBeDefined();
    expect(await hub.repos.workspaces.findById(workspace.id)).toBeUndefined();
    // The machine applies its own content-type rule.
    await request(hubServer)
      .post(via('workspaces'))
      .set('Cookie', session)
      .type('form')
      .send('path=x')
      .expect(400);

    // Raw bytes beyond the hub's JSON limit go up and come back unchanged.
    const bytes = Buffer.alloc(300_000, 7);
    const put = await request(hubServer)
      .put(via(`workspaces/${workspace.id}/uploads/${newUploadId()}?name=a.png`))
      .set('Cookie', session)
      .set('Content-Type', 'application/octet-stream')
      .send(bytes)
      .expect(200);
    const { path } = put.body as { path: string };
    const raw = await request(hubServer)
      .get(via(`workspaces/${workspace.id}/files/raw?path=${encodeURIComponent(path)}`))
      .set('Cookie', session)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          done(null, Buffer.concat(chunks));
        });
      })
      .expect(200);
    expect(Buffer.compare(raw.body as Buffer, bytes)).toBe(0);

    const board = await request(hubServer)
      .get(via(`workspaces/${workspace.id}/board`))
      .set('Cookie', session)
      .expect(200);
    const { board: b } = board.body as BoardSnapshotResponse;
    const stream = readEvents(hubServer, via(`workspaces/${workspace.id}/events`), {
      Cookie: session,
    });
    const stop = await stream.ready;
    await waitFor(() => machine.hub.subscriberCount(workspace.id) === 1);
    expect(stream.headers()).toMatchObject({ 'content-type': 'text/event-stream; charset=utf-8' });
    expect(stream.headers()['content-encoding']).toBeUndefined();
    const itemId = newItemId();
    await request(hubServer)
      .post(via(`boards/${b.id}/items`))
      .set('Cookie', session)
      .send({ id: itemId, kind: 'note', x: 0, y: 0 })
      .expect(201);
    await waitFor(() => stream.events.length >= 1);
    expect(stream.events).toMatchObject([{ type: 'board.item_upserted', item: { id: itemId } }]);
    // Closing the browser's stream closes the machine's.
    stop();
    await waitFor(() => machine.hub.subscriberCount(workspace.id) === 0);
    expect(machine.hub.subscriberCount(workspace.id)).toBe(0);
  });

  it("keeps requests inside the machine's api and reports an offline machine", async () => {
    // Sent as written: an HTTP client would resolve the dot segments itself.
    const statusOf = (path: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const { port } = hubServer.address() as AddressInfo;
        get({ port, path, headers: { Cookie: session } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        }).on('error', reject);
      });
    expect(await statusOf('/api/machines/mac/health')).toBe(200);
    for (const rest of [
      'AUTH/status',
      '%2e%2e/health',
      'x/../../health',
      '%5C..%5Chealth',
      'machines',
      '/health',
      '',
    ]) {
      expect(await statusOf(`/api/machines/mac/${rest}`)).toBe(404);
    }
    await request(hubServer).get('/api/machines/nope/health').set('Cookie', session).expect(404);
    const offline = await request(hubServer)
      .post('/api/machines/gone/workspaces')
      .set('Cookie', session)
      .send({ id: newWorkspaceId(), path: '~/proj' })
      .expect(503);
    expect(offline.body).toMatchObject({ error: { code: 'machine_unavailable' } });
  });
});
