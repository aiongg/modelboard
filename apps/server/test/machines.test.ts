import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { FALLBACK_MODELS, newAgentId, toTimestamp } from '@modelboard/shared';
import type {
  AgentId,
  CreatePairingCodeResponse,
  HubLinkStatus,
  InternalMessageInput,
  ListMachinesResponse,
} from '@modelboard/shared';
import type { Express } from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentHostClient } from '../src/agent-host/client.ts';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { createAuthRecord, writeAuthFile } from '../src/auth/auth-file.ts';
import type { AppDeps } from '../src/http/app.ts';
import type { TestApp } from './helpers.ts';
import { MachineRegistry } from '../src/machines/registry.ts';
import { isPlainPath, passedResponseHeaders } from '../src/http/machines.ts';
import { buildTestApp, INTERNAL_SECRET, waitFor } from './helpers.ts';

/** The hub serves the browser; the machine dials out to it and listens on nothing. */
let hub: TestApp;
let machine: TestApp;
let hubServer: Server;
let hubUrl: string;
let hubSession: string;
let machineSession: string;
/** The messages each instance's agent host was given. */
let hubSent: { agentId: AgentId; input: InternalMessageInput }[];
let machineSent: { agentId: AgentId; input: InternalMessageInput }[];
/** Upgraded sockets, which closing the server leaves open. */
const linkSockets = new Set<Socket>();

const login = async (t: TestApp): Promise<string> => {
  await writeAuthFile(t.authFile, await createAuthRecord('correct horse'));
  const res = await request(t.app)
    .post('/api/auth/login')
    .send({ password: 'correct horse' })
    .expect(204);
  return (res.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
};

const listen = (app: Express, port = 0): Promise<Server> =>
  new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => {
      resolve(server);
    });
    server.on('upgrade', (req, socket: Socket, head: Buffer) => {
      linkSockets.add(socket);
      hub.machines.handleUpgrade(req, socket, head);
    });
  });

const stopHubServer = async (): Promise<void> => {
  hubServer.closeAllConnections();
  for (const socket of linkSockets) socket.destroy();
  linkSockets.clear();
  await new Promise((resolve) => hubServer.close(resolve));
};

const newCode = async (): Promise<string> => {
  const res = await request(hub.app).post('/api/pairing-codes').set('Cookie', hubSession).send({});
  expect(res.status).toBe(201);
  return (res.body as CreatePairingCodeResponse).code;
};

/** Pairs the machine through its own api, as its settings page does. */
const pair = async (): Promise<HubLinkStatus> => {
  const res = await request(machine.app)
    .put('/api/hub')
    .set('Cookie', machineSession)
    .send({ url: hubUrl, code: await newCode(), name: 'Mac' })
    .expect(200);
  return res.body as HubLinkStatus;
};

const listMachines = async (): Promise<ListMachinesResponse['machines']> =>
  (
    (await request(hub.app).get('/api/machines').set('Cookie', hubSession).expect(200))
      .body as ListMachinesResponse
  ).machines;

/** An agent host that takes every message. */
const recordingHost = (
  sent: { agentId: AgentId; input: InternalMessageInput }[],
): AgentHostClient =>
  Object.assign(new UnavailableAgentHostClient(FALLBACK_MODELS), {
    sendMessage: (agentId: AgentId, input: InternalMessageInput) => {
      sent.push({ agentId, input });
      return Promise.resolve();
    },
  });

const start = async (
  releaseTimes: { hub?: number; machine?: number } = {},
  machineDeps: Partial<AppDeps> = {},
): Promise<void> => {
  hubSent = [];
  machineSent = [];
  hub = await buildTestApp('password', undefined, recordingHost(hubSent), {
    ...(releaseTimes.hub !== undefined && { releaseTime: releaseTimes.hub }),
  });
  machine = await buildTestApp(
    'password',
    undefined,
    recordingHost(machineSent),
    {
      retryMs: { min: 10, max: 50 },
      pollMs: 20,
      ...(releaseTimes.machine !== undefined && { releaseTime: releaseTimes.machine }),
    },
    undefined,
    machineDeps,
  );
  hubSession = await login(hub);
  machineSession = await login(machine);
  hubServer = await listen(hub.app);
  hubUrl = `http://127.0.0.1:${(hubServer.address() as AddressInfo).port}`;
};

const stop = async (): Promise<void> => {
  await machine.close();
  await stopHubServer();
  await hub.close();
};

beforeEach(() => start());
afterEach(stop);

describe('machines', () => {
  it('pairs with a one-time code and lists the machine', async () => {
    const status = await pair();
    expect(status).toMatchObject({ state: 'online', hubUrl, name: 'Mac', error: null });
    const id = status.machineId ?? '';
    expect(await listMachines()).toEqual([
      {
        id,
        name: 'Mac',
        online: true,
        release: expect.stringMatching(/^test-/) as string,
        // Neither test release has a time, so neither shows to be later.
        releaseVsHub: 'different',
        allowAgents: false,
        mode: 'instance',
      },
    ]);
  });

  it("shows each machine's release against the hub's, and an update that has not taken", async () => {
    await stop();
    const update = {
      release: 'later',
      attempts: 2,
      lastAttemptAt: toTimestamp(new Date('2026-12-18T09:00:00.000Z')),
      nextAttemptAt: toTimestamp(new Date('2026-12-18T09:40:00.000Z')),
    };
    await start({ hub: 2000, machine: 1000 }, { updateAttempt: () => Promise.resolve(update) });
    await pair();
    const res = await request(hub.app).get('/api/machines').set('Cookie', hubSession).expect(200);
    const body = res.body as ListMachinesResponse;
    expect(body.hub).toEqual({
      release: expect.stringMatching(/^test-/) as string,
      releaseTime: 2000,
    });
    expect(body.machines).toEqual([
      expect.objectContaining({ releaseTime: 1000, releaseVsHub: 'behind', update }),
    ]);
  });

  it('uses each code once', async () => {
    const code = await newCode();
    const first = await request(machine.app)
      .put('/api/hub')
      .set('Cookie', machineSession)
      .send({ url: hubUrl, code, name: 'Mac' })
      .expect(200);
    // The same request again answers as before and pairs nothing new.
    const again = await request(machine.app)
      .put('/api/hub')
      .set('Cookie', machineSession)
      .send({ url: hubUrl, code, name: 'Mac' })
      .expect(200);
    expect((again.body as HubLinkStatus).machineId).toBe((first.body as HubLinkStatus).machineId);
    await request(hub.app).post('/api/link/pair').send({ code, name: 'Other' }).expect(401);
    expect(await listMachines()).toHaveLength(1);
    // Codes are made for browser sessions only.
    await request(hub.app).post('/api/pairing-codes').send({}).expect(401);
  });

  it('trusts requests over the link only', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    const { credential } = JSON.parse(await readFile(machine.hubLinkFile, 'utf8')) as {
      credential: string;
    };

    // From the network, the machine wants its own session, whatever else comes along.
    await request(machine.app).get('/api/projects').expect(401);
    await request(machine.app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${credential}`)
      .expect(401);
    // The credential opens a link on the hub, not its api.
    await request(hub.app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${credential}`)
      .expect(401);

    // Over the link: the machine's api, but not its machines, hub link or pairing codes.
    const statusOf = async (method: string, path: string): Promise<number> => {
      const stream = hub.machines.request(id, {
        ':method': method,
        ':path': path,
        'content-type': 'application/json',
      });
      if (!stream) throw new Error('link is down');
      stream.end();
      stream.resume();
      return new Promise((resolve) =>
        stream.on('response', (h) => {
          resolve(Number(h[':status']));
        }),
      );
    };
    expect(await statusOf('GET', '/api/projects')).toBe(200);
    expect(await statusOf('GET', '/api/machines')).toBe(403);
    expect(await statusOf('GET', '/api/hub')).toBe(403);
    expect(await statusOf('DELETE', '/api/hub')).toBe(403);
    expect(await statusOf('POST', '/api/pairing-codes')).toBe(403);
    expect(await statusOf('POST', '/api/link/pair')).toBe(403);
    expect(await statusOf('GET', '/health')).toBe(404);

    // The hub does not pass a browser's requests through to the machine.
    await request(hubServer)
      .get(`/api/machines/${id}/health`)
      .set('Cookie', hubSession)
      .expect(404);
  });

  it('reconnects after the hub restarts, and reports it offline meanwhile', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    const { port } = hubServer.address() as AddressInfo;
    await stopHubServer();
    await waitFor(() => machine.hubLink.status().state === 'connecting');
    expect(machine.hubLink.status().state).toBe('connecting');
    expect((await listMachines())[0]).toEqual({
      id,
      name: 'Mac',
      online: false,
      allowAgents: false,
      mode: 'instance',
    });
    const offline = await request(hub.app)
      .get(`/api/claude-accounts?machine=${id}`)
      .set('Cookie', hubSession)
      .expect(503);
    expect(offline.body).toMatchObject({ error: { code: 'machine_unavailable' } });

    hubServer = await listen(hub.app, port);
    await waitFor(() => machine.hubLink.status().state === 'online');
    expect(machine.hubLink.status().state).toBe('online');
    await request(hubServer)
      .get(`/api/claude-accounts?machine=${id}`)
      .set('Cookie', hubSession)
      .expect(200);
  });

  it('redials when the hub stops answering on a link that stays open', async () => {
    await machine.close();
    machine = await buildTestApp('password', undefined, recordingHost(machineSent), {
      heartbeatMs: 50,
      retryMs: { min: 10, max: 50 },
      pollMs: 20,
    });
    machineSession = await login(machine);
    const { machineId } = await pair();
    const silent = [...linkSockets];
    expect(silent).toHaveLength(1);
    // The hub reads nothing more from the link, so the machine's pings go unanswered.
    for (const socket of silent) socket.pause();

    await waitFor(() => linkSockets.size > silent.length);
    await waitFor(() => machine.hubLink.status().state === 'online');
    expect(linkSockets.size).toBeGreaterThan(silent.length);
    expect(machine.hubLink.status().state).toBe('online');
    await request(hubServer)
      .get(`/api/claude-accounts?machine=${machineId ?? ''}`)
      .set('Cookie', hubSession)
      .expect(200);
  });

  it('stops a removed machine from coming back', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    await request(hub.app)
      .delete(`/api/machines/${id}`)
      .set('Cookie', hubSession)
      .set('Content-Type', 'application/json')
      .expect(204);
    await waitFor(() => machine.hubLink.status().state === 'removed');
    expect(machine.hubLink.status()).toMatchObject({ state: 'removed', hubUrl, machineId: id });
    await waitFor(() => !existsSync(machine.hubLinkFile));
    expect(existsSync(machine.hubLinkFile)).toBe(false);
    expect(await listMachines()).toEqual([]);
    await request(hub.app)
      .get(`/api/claude-accounts?machine=${id}`)
      .set('Cookie', hubSession)
      .expect(404);

    // A machine removed while offline learns it when it next dials in.
    const second = await pair();
    const { port } = hubServer.address() as AddressInfo;
    await stopHubServer();
    await hub.machines.remove(second.machineId ?? '');
    hubServer = await listen(hub.app, port);
    await waitFor(() => machine.hubLink.status().state === 'removed');
    expect(machine.hubLink.status().state).toBe('removed');
  });

  it('keeps the link while the link file cannot be read, and drops it once the file is gone', async () => {
    const { machineId } = await pair();
    const saved = readFileSync(machine.hubLinkFile, 'utf8');
    const pause = () => new Promise((r) => setTimeout(r, 100));
    writeFileSync(machine.hubLinkFile, '{"credential": "half a fi');
    await pause();
    expect(machine.hubLink.status()).toMatchObject({ state: 'online', machineId });
    writeFileSync(machine.hubLinkFile, saved);
    chmodSync(machine.hubLinkFile, 0o000);
    await pause();
    expect(machine.hubLink.status()).toMatchObject({ state: 'online', machineId });
    chmodSync(machine.hubLinkFile, 0o600);
    await pause();
    expect(await listMachines()).toMatchObject([{ id: machineId, online: true }]);

    rmSync(machine.hubLinkFile);
    await waitFor(() => machine.hubLink.status().state === 'none');
    expect(machine.hubLink.status().state).toBe('none');
  });

  it('lets the machine disconnect itself', async () => {
    await pair();
    await request(machine.app)
      .delete('/api/hub')
      .set('Cookie', machineSession)
      .set('Content-Type', 'application/json')
      .expect(204);
    expect(machine.hubLink.status()).toMatchObject({ state: 'none', hubUrl: null });
    expect(existsSync(machine.hubLinkFile)).toBe(false);
    // The hub forgets it once the link's close reaches it.
    let machines = await listMachines();
    for (let i = 0; i < 100 && machines.length > 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
      machines = await listMachines();
    }
    expect(machines).toEqual([]);
  });
});

describe('passed-through responses', () => {
  const sent = (type: string | undefined, more: Record<string, string> = {}) =>
    passedResponseHeaders({
      ...(type !== undefined && { 'content-type': type }),
      'content-security-policy': "default-src *; script-src 'unsafe-inline'",
      'access-control-allow-origin': '*',
      'set-cookie': ['a=b'],
      ...more,
    });

  it('keeps data, streams and media as they are, under the hub policy', () => {
    for (const type of [
      'application/json; charset=utf-8',
      'text/event-stream',
      'application/octet-stream',
      'image/png',
      'video/mp4',
    ]) {
      const headers = sent(type, { 'content-disposition': 'inline; filename="a"' });
      expect(headers).toEqual({
        'content-type': type,
        'content-disposition': 'inline; filename="a"',
        'x-content-type-options': 'nosniff',
      });
    }
    // A PDF goes without CSP, so the browser's viewer may run (the hub's header is removed).
    const pdf = sent('application/pdf');
    expect('content-security-policy' in pdf && pdf['content-security-policy']).toBeUndefined();
  });

  it('downloads, in a sandbox, anything that could run as a page in the hub origin', () => {
    for (const type of [
      'text/html; charset=utf-8',
      'image/svg+xml',
      'application/xhtml+xml',
      'text/xml',
      'application/javascript',
      'TEXT/HTML',
      'application/x-unknown',
      undefined,
    ]) {
      expect(sent(type, { 'content-disposition': 'inline' })).toMatchObject({
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'content-disposition': 'attachment',
        'x-content-type-options': 'nosniff',
      });
      expect(sent(type)['access-control-allow-origin']).toBeUndefined();
    }
  });

  it("keeps a machine's download file name", () => {
    const named = `attachment; filename="a.ts"; filename*=UTF-8''a.ts`;
    expect(
      sent('application/octet-stream', { 'content-disposition': named })['content-disposition'],
    ).toBe(named);
    expect(sent('text/html', { 'content-disposition': named })['content-disposition']).toBe(named);
  });
});

describe('renaming', () => {
  it('renames a machine, keeps the name across a registry reload, and refuses bad names', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    const patch = (path: string, body: unknown) =>
      request(hub.app)
        .patch(path)
        .set('Cookie', hubSession)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify(body));

    const res = await patch(`/api/machines/${id}`, { name: '  Studio  ' }).expect(200);
    expect(res.body).toMatchObject({ id, name: 'Studio', online: true });
    expect((await listMachines())[0]?.name).toBe('Studio');
    const reloaded = new MachineRegistry(hub.machines.registry.path, pino({ level: 'silent' }));
    expect((await reloaded.get(id))?.name).toBe('Studio');

    await patch(`/api/machines/${id}`, { name: '   ' }).expect(400);
    await patch(`/api/machines/${id}`, { name: 'x'.repeat(101) }).expect(400);
    await patch(`/api/machines/${id}`, {}).expect(400);
    await patch('/api/machines/nope', { name: 'A' }).expect(404);
    await request(hub.app).patch(`/api/machines/${id}`).send({ name: 'A' }).expect(401);
    expect((await listMachines())[0]?.name).toBe('Studio');
  });
});

describe('internal api', () => {
  const internal = (path: string) =>
    request(hub.internalApi).get(path).set('Authorization', `Bearer ${INTERNAL_SECRET}`);

  it('lists the machines and passes only runner routes to them, behind its secret', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    await request(hub.internalApi).get('/internal/machines').expect(401);
    const listed = await internal('/internal/machines').expect(200);
    expect(listed.body).toEqual({
      machines: [{ id, name: 'Mac', mode: 'instance', allowAgents: false, online: true }],
    });
    await internal(`/internal/machines/${id}/runner/mode`).expect(200);
    for (const rest of ['health', 'projects', 'runner/%2e%2e/health', 'runner/x/../../health']) {
      await internal(`/internal/machines/${id}/${rest}`).expect(404);
    }
    await internal(`/internal/machines/${newAgentId()}/runner/mode`).expect(404);
  });
});

describe('plain paths', () => {
  it('refuses paths that would leave where they point', () => {
    for (const path of ['/history', '/history/abc/x', '/claude-accounts/', '/fs?x=1']) {
      expect(isPlainPath(path.replace(/\?.*$/, ''))).toBe(true);
    }
    for (const path of ['', '/', '/a//b', '/%2e%2e/x', '/x/../y', '/a%5Cb', '/%zz']) {
      expect(isPlainPath(path)).toBe(false);
    }
  });
});
