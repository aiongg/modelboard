import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  FALLBACK_MODELS,
  newAgentId,
  newItemId,
  newMessageId,
  newUploadId,
  newProjectId,
  PEER_HOPS_MAX,
  PEER_RATE,
} from '@modelboard/shared';
import type {
  AgentId,
  BoardSnapshotResponse,
  CreatePairingCodeResponse,
  HubLinkStatus,
  InternalMessageInput,
  ListMachinesResponse,
  MachineSummary,
  PeerAgentResponse,
  PeerAgentsResponse,
  PeerMachinesResponse,
  ProjectResponse,
} from '@modelboard/shared';
import type { Express } from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentHostClient } from '../src/agent-host/client.ts';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { createAuthRecord, writeAuthFile } from '../src/auth/auth-file.ts';
import type { TestApp } from './helpers.ts';
import { MachineRegistry } from '../src/machines/registry.ts';
import { passedResponseHeaders } from '../src/http/machines.ts';
import { buildTestApp, PEER_SECRET, readEvents, waitFor } from './helpers.ts';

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

beforeEach(async () => {
  hubSent = [];
  machineSent = [];
  hub = await buildTestApp('password', undefined, recordingHost(hubSent));
  machine = await buildTestApp('password', undefined, recordingHost(machineSent), {
    retryMs: { min: 10, max: 50 },
    pollMs: 20,
  });
  hubSession = await login(hub);
  machineSession = await login(machine);
  hubServer = await listen(hub.app);
  hubUrl = `http://127.0.0.1:${(hubServer.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await machine.close();
  await stopHubServer();
  await hub.close();
});

describe('machines', () => {
  it('pairs with a one-time code and passes requests, uploads and streams over the link', async () => {
    const status = await pair();
    expect(status).toMatchObject({ state: 'online', hubUrl, name: 'Mac', error: null });
    const id = status.machineId ?? '';
    expect(await listMachines()).toEqual([
      {
        id,
        name: 'Mac',
        online: true,
        release: expect.stringMatching(/^test-/) as string,
        allowAgents: false,
        mode: 'instance',
      },
    ]);

    const via = (path: string) => `/api/machines/${id}/${path}`;
    const created = await request(hubServer)
      .post(via('projects'))
      .set('Cookie', hubSession)
      .send({ id: newProjectId(), path: '~/proj' })
      .expect(201);
    const { project } = created.body as ProjectResponse;
    expect(await machine.repos.projects.findById(project.id)).toBeDefined();
    expect(await hub.repos.projects.findById(project.id)).toBeUndefined();
    // The machine applies its own content-type rule.
    await request(hubServer)
      .post(via('projects'))
      .set('Cookie', hubSession)
      .type('form')
      .send('path=x')
      .expect(400);

    // Raw bytes beyond the hub's JSON limit go up and come back unchanged.
    const bytes = Buffer.alloc(3_000_000, 7);
    const put = await request(hubServer)
      .put(via(`projects/${project.id}/uploads/${newUploadId()}?name=a.png`))
      .set('Cookie', hubSession)
      .set('Content-Type', 'application/octet-stream')
      .send(bytes)
      .expect(200);
    const { path } = put.body as { path: string };
    const raw = await request(hubServer)
      .get(via(`projects/${project.id}/files/raw?path=${encodeURIComponent(path)}`))
      .set('Cookie', hubSession)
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
    // An image shows inline, under the hub's own policy.
    expect(raw.headers['content-type']).toBe('image/png');
    expect(raw.headers['content-disposition']).toBeUndefined();
    expect(raw.headers['content-security-policy']).not.toContain('sandbox');

    const board = await request(hubServer)
      .get(via(`projects/${project.id}/board`))
      .set('Cookie', hubSession)
      .expect(200);
    const { board: b } = board.body as BoardSnapshotResponse;
    const stream = readEvents(hubServer, via(`projects/${project.id}/events`), {
      Cookie: hubSession,
    });
    const stop = await stream.ready;
    await waitFor(() => machine.hub.subscriberCount(project.id) === 1);
    expect(stream.headers()).toMatchObject({ 'content-type': 'text/event-stream; charset=utf-8' });
    expect(stream.headers()['content-encoding']).toBeUndefined();
    // Requests made while the stream is open do not wait behind it.
    const itemId = newItemId();
    await request(hubServer)
      .post(via(`boards/${b.id}/items`))
      .set('Cookie', hubSession)
      .send({ id: itemId, kind: 'note', x: 0, y: 0 })
      .expect(201);
    await waitFor(() => stream.events.length >= 1);
    expect(stream.events).toMatchObject([{ type: 'board.item_upserted', item: { id: itemId } }]);
    // Closing the browser's stream closes the machine's.
    stop();
    await waitFor(() => machine.hub.subscriberCount(project.id) === 0);
    expect(machine.hub.subscriberCount(project.id)).toBe(0);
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

    // Sent as written: an HTTP client would resolve the dot segments itself.
    const hubStatusOf = (path: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const { port } = hubServer.address() as AddressInfo;
        get({ port, path, headers: { Cookie: hubSession } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        }).on('error', reject);
      });
    expect(await hubStatusOf(`/api/machines/${id}/health`)).toBe(200);
    for (const rest of [
      'AUTH/status',
      'hub',
      'pairing-codes',
      'link/pair',
      '%2e%2e/health',
      'x/../../health',
      '%5C..%5Chealth',
      'machines',
      '/health',
      '',
    ]) {
      expect(await hubStatusOf(`/api/machines/${id}/${rest}`)).toBe(404);
    }
    await request(hubServer).get('/api/machines/nope/health').set('Cookie', hubSession).expect(404);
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
      .get(`/api/machines/${id}/projects`)
      .set('Cookie', hubSession)
      .expect(503);
    expect(offline.body).toMatchObject({ error: { code: 'machine_unavailable' } });

    hubServer = await listen(hub.app, port);
    await waitFor(() => machine.hubLink.status().state === 'online');
    expect(machine.hubLink.status().state).toBe('online');
    await request(hubServer)
      .get(`/api/machines/${id}/projects`)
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
      .get(`/api/machines/${machineId ?? ''}/projects`)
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
    await request(hub.app).get(`/api/machines/${id}/health`).set('Cookie', hubSession).expect(404);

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

describe('peer messages', () => {
  /** A project with one agent, made through `t`'s own api. */
  const addAgent = async (t: TestApp, session: string, title: string): Promise<AgentId> => {
    const created = await request(t.app)
      .post('/api/projects')
      .set('Cookie', session)
      .send({ id: newProjectId(), path: '~/proj' });
    // 200 when the folder is open already.
    expect(created.ok).toBe(true);
    const { project } = created.body as ProjectResponse;
    const agentId = newAgentId();
    await request(t.app)
      .post(`/api/projects/${project.id}/agents`)
      .set('Cookie', session)
      .send({ agentId, title })
      .expect(201);
    return agentId;
  };

  /** The peer api, as the agent host on `t`'s computer calls it. */
  const peerApi = (t: TestApp, body: object) =>
    request(t.peerApi).post('/peer').set('Authorization', `Bearer ${PEER_SECRET}`).send(body);

  const allow = async (id: string, allowAgents: boolean): Promise<MachineSummary> =>
    (
      await request(hub.app)
        .patch(`/api/machines/${id}`)
        .set('Cookie', hubSession)
        .send({ allowAgents })
        .expect(200)
    ).body as MachineSummary;

  it('lists, reads and messages agents both ways, machine to hub only once allowed', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    const onHub = await addAgent(hub, hubSession, 'Planner');
    const onMachine = await addAgent(machine, machineSession, 'Builder');

    // Hub to machine needs no setting.
    const machines = (await peerApi(hub, { from: onHub, op: 'machines' }).expect(200))
      .body as PeerMachinesResponse;
    expect(machines.machines).toEqual([{ id, name: 'Mac', online: true }]);
    const listed = (await peerApi(hub, { from: onHub, machine: id, op: 'list' }).expect(200))
      .body as PeerAgentsResponse;
    expect(listed.agents).toMatchObject([{ id: onMachine, title: 'Builder', status: 'idle' }]);
    const read = await peerApi(hub, { from: onHub, machine: id, op: 'read', agentId: onMachine });
    expect((read.body as PeerAgentResponse).agent).toMatchObject({
      id: onMachine,
      lastReply: null,
    });
    const toMachine = {
      from: onHub,
      machine: id,
      op: 'send',
      agentId: onMachine,
      messageId: newMessageId(),
      text: 'Is the build green?',
    };
    await peerApi(hub, toMachine).expect(202);
    expect(machineSent).toEqual([
      {
        agentId: onMachine,
        input: {
          messageId: toMachine.messageId,
          text: 'Is the build green?',
          attachments: [],
          source: {
            agentId: onHub,
            peer: { machineId: 'hub', machineName: new URL(hubUrl).host, title: 'Planner' },
            hops: 1,
          },
        },
      },
    ]);

    // Machine to hub: refused until the hub allows this machine.
    const toHub = {
      from: onMachine,
      machine: 'hub',
      op: 'send',
      agentId: onHub,
      messageId: newMessageId(),
      text: 'Green.',
    };
    const refused = await peerApi(machine, toHub).expect(403);
    expect(refused.body).toMatchObject({ error: { code: 'peer_not_allowed' } });
    expect(await allow(id, true)).toMatchObject({ id, allowAgents: true });
    expect((await listMachines())[0]?.allowAgents).toBe(true);
    const fromMachine = await peerApi(machine, { from: onMachine, machine: 'hub', op: 'list' });
    expect((fromMachine.body as PeerAgentsResponse).agents).toMatchObject([{ id: onHub }]);
    await peerApi(machine, toHub).expect(202);
    // A retry delivers the same message id, which the host stores once.
    await peerApi(machine, toHub).expect(202);
    const fromBuilder = {
      agentId: onMachine,
      peer: { machineId: id, machineName: 'Mac', title: 'Builder' },
      hops: 1,
    };
    expect(hubSent.map((s) => s.input.source)).toEqual([fromBuilder, fromBuilder]);
    await allow(id, false);
    await peerApi(machine, toHub).expect(403);

    // Local messages go as from another agent here.
    const second = await addAgent(hub, hubSession, 'Reviewer');
    await peerApi(hub, { ...toMachine, machine: undefined, agentId: second }).expect(202);
    expect(hubSent.at(-1)?.input.source).toEqual({ agentId: onHub, agentSend: true, hops: 1 });
    // A chain of messages keeps its count across machines, and ends at its limit.
    await peerApi(hub, { ...toMachine, messageId: newMessageId(), hops: 4 }).expect(202);
    expect(machineSent.at(-1)?.input.source).toMatchObject({ hops: 4 });
    const tooLong = { ...toMachine, messageId: newMessageId(), hops: PEER_HOPS_MAX + 1 };
    expect((await peerApi(hub, tooLong).expect(429)).body).toMatchObject({
      error: { code: 'rate_limited', message: expect.stringMatching(/chain/) as unknown },
    });

    // An agent this instance does not have is not found.
    await peerApi(hub, { from: onHub, op: 'read', agentId: newAgentId() }).expect(404);
  });

  it('keeps the peer api and routes to their callers', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    const onHub = await addAgent(hub, hubSession, 'Planner');
    const onMachine = await addAgent(machine, machineSession, 'Builder');
    await allow(id, true);
    const { credential } = JSON.parse(await readFile(machine.hubLinkFile, 'utf8')) as {
      credential: string;
    };
    const send = (sender: object) => ({
      messageId: newMessageId(),
      text: 'hi',
      sender: { machineName: 'x', agentId: onMachine, title: 'Builder', ...sender },
    });

    // The peer api wants its secret and an agent of this instance as the caller.
    await request(hub.peerApi).post('/peer').send({ from: onHub, op: 'machines' }).expect(401);
    await peerApi(hub, { from: newAgentId(), op: 'machines' }).expect(403);
    // A machine names only itself and its hub.
    const other = await peerApi(machine, { from: onMachine, machine: newAgentId(), op: 'list' });
    expect(other.status).toBe(403);

    // A machine cannot speak for another machine.
    const path = `/api/link/peer/agents/${onHub}/messages`;
    const spoofed = await request(hubServer)
      .post(path)
      .set('Authorization', `Bearer ${credential}`)
      .send(send({ machineId: newAgentId() }))
      .expect(403);
    expect(spoofed.body).toMatchObject({ error: { code: 'forbidden' } });
    await request(hubServer)
      .post(path)
      .set('Authorization', `Bearer ${credential}`)
      .send(send({ machineId: id }))
      .expect(202);
    await request(hubServer)
      .post(path)
      .send(send({ machineId: id }))
      .expect(401);
    expect(hubSent).toHaveLength(1);

    // The hub-only routes: not for a browser, not passed through, not for a machine's link.
    await request(machine.app).get('/api/peer/agents').set('Cookie', machineSession).expect(403);
    await request(hubServer)
      .get(`/api/machines/${id}/peer/agents`)
      .set('Cookie', hubSession)
      .expect(404);
    const overLink = hub.machines.request(id, {
      ':method': 'GET',
      ':path': '/api/link/peer/agents',
    });
    if (!overLink) throw new Error('link is down');
    overLink.end();
    overLink.resume();
    const status = await new Promise((resolve) => {
      overLink.on('response', (h) => {
        resolve(h[':status']);
      });
    });
    expect(status).toBe(403);
  });

  it('limits how many messages one agent sends', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    const onHub = await addAgent(hub, hubSession, 'Planner');
    const onMachine = await addAgent(machine, machineSession, 'Builder');
    const message = () => ({
      from: onHub,
      machine: id,
      op: 'send',
      agentId: onMachine,
      messageId: newMessageId(),
      text: 'again',
    });
    const first = message();
    await peerApi(hub, first).expect(202);
    for (let i = 1; i < PEER_RATE.messages; i++) await peerApi(hub, message()).expect(202);
    const limited = await peerApi(hub, message()).expect(429);
    expect(limited.body).toMatchObject({ error: { code: 'rate_limited' } });
    // A retry of a message that went still goes.
    await peerApi(hub, first).expect(202);
    expect(machineSent).toHaveLength(PEER_RATE.messages + 1);
  });

  it('answers machine_unavailable for an offline target, without queueing', async () => {
    const { machineId } = await pair();
    const id = machineId ?? '';
    await allow(id, true);
    const onHub = await addAgent(hub, hubSession, 'Planner');
    const onMachine = await addAgent(machine, machineSession, 'Builder');
    await stopHubServer();
    await waitFor(
      () => machine.hubLink.status().state === 'connecting' && !hub.machines.isOnline(id),
    );
    const toMachine = await peerApi(hub, {
      from: onHub,
      machine: id,
      op: 'send',
      agentId: onMachine,
      messageId: newMessageId(),
      text: 'there?',
    }).expect(503);
    expect(toMachine.body).toMatchObject({ error: { code: 'machine_unavailable' } });
    const toHub = await peerApi(machine, { from: onMachine, machine: 'hub', op: 'list' }).expect(
      503,
    );
    expect(toHub.body).toMatchObject({ error: { code: 'machine_unavailable' } });
    expect(machineSent).toEqual([]);
    expect(hubSent).toEqual([]);
    hubServer = await listen(hub.app);
  });
});
