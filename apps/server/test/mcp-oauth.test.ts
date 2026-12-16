import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpOAuthConnectResponse, McpServerListResponse } from '@modelboard/shared';
import { pino } from 'pino';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FakeOAuth } from '../../agent-host/test/fake-oauth.ts';
import { startFakeOAuth } from '../../agent-host/test/fake-oauth.ts';
import { PendingOAuthFlows } from '../src/http/mcp-oauth.ts';
import type { TestApp } from './helpers.ts';
import { buildTestApp } from './helpers.ts';

const ORIGIN = 'http://127.0.0.1:4567';

let t: TestApp;
let fake: FakeOAuth;
let clock: number;
let flows: PendingOAuthFlows;
const logs: string[] = [];
beforeEach(async () => {
  fake = await startFakeOAuth();
  clock = Date.now();
  flows = new PendingOAuthFlows(() => clock);
  logs.length = 0;
  t = await buildTestApp('disabled', undefined, undefined, undefined, undefined, {
    mcpOAuthFlows: flows,
    logger: pino({ level: 'info' }, { write: (line: string) => logs.push(line) }),
  });
});
afterEach(async () => {
  flows.close();
  await t.close();
  await fake.close();
});

const addServer = async (auth = 'oauth'): Promise<string> => {
  const id = randomUUID();
  await request(t.app)
    .put(`/api/mcp-servers/${id}`)
    .send({ scope: { kind: 'all' }, name: 'docs', transport: 'http', url: fake.mcpUrl, auth })
    .expect(204);
  return id;
};

/** Connect, then the authorization server's sign-in page: the callback path it redirects to. */
const authorize = async (id: string): Promise<string> => {
  const connect = await request(t.app)
    .post(`/api/mcp-servers/${id}/oauth/connect`)
    .set('Origin', ORIGIN)
    .send({ returnTo: '/settings/mcp' })
    .expect(200);
  const page = await fetch((connect.body as McpOAuthConnectResponse).authorizeUrl, {
    redirect: 'manual',
  });
  const back = new URL(page.headers.get('location') ?? '');
  expect(back.origin + back.pathname).toBe(`${ORIGIN}/api/mcp/oauth/callback`);
  return back.pathname + back.search;
};

const listed = async () => {
  const res = await request(t.app).get('/api/mcp-servers').expect(200);
  return res.body as McpServerListResponse;
};

describe('MCP OAuth sign-in', () => {
  it('stores the tokens encrypted and connects the server; the state works once', async () => {
    const id = await addServer();
    const callback = await authorize(id);
    const state = new URL(callback, ORIGIN).searchParams.get('state') ?? '';
    expect(Buffer.from(state, 'base64url')).toHaveLength(32);

    const done = await request(t.app).get(callback).expect(303);
    expect(done.headers['location']).toBe(`/settings/mcp?oauth=connected&server=${id}`);
    expect(fake.tokenRequests).toEqual([
      { grantType: 'authorization_code', resource: fake.mcpUrl },
    ]);

    const { servers, statuses } = await listed();
    const secretId = servers[0]?.oauthSecretId ?? '';
    expect(secretId).not.toBe('');
    expect(statuses).toMatchObject([{ serverId: id, state: 'connected' }]);
    const row = await t.repos.secrets.findById(secretId);
    expect(row).toMatchObject({ kind: 'oauth', name: `mcp-oauth.${id}`, projectId: null });
    for (const value of fake.issued) {
      expect(row?.value).not.toContain(value);
      expect(logs.join('')).not.toContain(value);
    }
    expect(logs.join('')).not.toContain(state);

    // The same callback again: refused, nothing exchanged or written.
    const again = await request(t.app).get(callback).expect(303);
    expect(again.headers['location']).toMatch(/^\/settings\/mcp\?oauth=error&message=/);
    expect(fake.tokenRequests).toHaveLength(1);
    expect(await t.repos.secrets.findById(secretId)).toEqual(row);

    // Signing out removes the secret; a retry is fine.
    for (let i = 0; i < 2; i++) {
      await request(t.app)
        .delete(`/api/mcp-servers/${id}/oauth`)
        .set('Content-Type', 'application/json')
        .expect(204);
    }
    const after = await listed();
    expect(after.servers[0]?.oauthSecretId).toBeNull();
    expect(after.statuses).toMatchObject([{ serverId: id, state: 'needs_sign_in' }]);
    expect(await t.repos.secrets.findById(secretId)).toBeUndefined();
  });

  it('refuses a state older than ten minutes without a write', async () => {
    const id = await addServer();
    const callback = await authorize(id);
    clock += 10 * 60_000 + 1;
    const res = await request(t.app).get(callback).expect(303);
    expect(res.headers['location']).toMatch(/^\/settings\/mcp\?oauth=error&message=/);
    expect(fake.tokenRequests).toEqual([]);
    expect((await listed()).servers[0]?.oauthSecretId).toBeNull();
    expect(await t.repos.secrets.list()).toEqual([]);
  });

  it('keeps the tokens across edits, and removes them with the server', async () => {
    const id = await addServer();
    await request(t.app)
      .get(await authorize(id))
      .expect(303);
    const secretId = (await listed()).servers[0]?.oauthSecretId ?? '';
    // A browser that sends a stale row does not clear the sign-in.
    await request(t.app)
      .put(`/api/mcp-servers/${id}`)
      .send({
        scope: { kind: 'all' },
        name: 'docs2',
        transport: 'http',
        url: fake.mcpUrl,
        auth: 'oauth',
        oauthSecretId: null,
      })
      .expect(204);
    expect((await listed()).servers[0]?.oauthSecretId).toBe(secretId);
    // Signing in again reuses the registration and the secret.
    await request(t.app)
      .get(await authorize(id))
      .expect(303);
    expect(fake.registrations).toBe(1);
    expect((await listed()).servers[0]?.oauthSecretId).toBe(secretId);

    await request(t.app)
      .delete(`/api/mcp-servers/${id}`)
      .set('Content-Type', 'application/json')
      .expect(204);
    expect(await t.repos.secrets.list()).toEqual([]);
  });

  it('refuses to connect a server without OAuth', async () => {
    const id = await addServer('none');
    await request(t.app).post(`/api/mcp-servers/${id}/oauth/connect`).send({}).expect(409);
  });

  it('says so in plain words when the server hides its sign-in discovery behind a login page', async () => {
    const wall = createServer((_req, res) => {
      res.writeHead(302, { location: 'https://team.login.example/cdn-cgi/access/login/mcp.test' });
      res.end();
    });
    await new Promise<void>((resolve) => wall.listen(0, '127.0.0.1', resolve));
    try {
      const id = randomUUID();
      const url = `http://127.0.0.1:${(wall.address() as AddressInfo).port}/mcp`;
      await request(t.app)
        .put(`/api/mcp-servers/${id}`)
        .send({ scope: { kind: 'all' }, name: 'walled', transport: 'http', url, auth: 'oauth' })
        .expect(204);
      const res = await request(t.app)
        .post(`/api/mcp-servers/${id}/oauth/connect`)
        .set('Origin', ORIGIN)
        .send({ returnTo: '/settings/mcp' })
        .expect(503);
      const message = (res.body as { error: { message: string } }).error.message;
      const [plain, technical] = message.split('\n');
      expect(plain).toBe(
        "This server doesn't offer sign-in that Modelboard can use: its sign-in discovery (/.well-known/oauth-protected-resource) redirects to a login page (team.login.example). Use an API key if the server supports one, or ask its owner to make discovery public.",
      );
      expect(technical?.length).toBeLessThan(130);
      const { statuses } = await listed();
      expect(statuses).toMatchObject([{ serverId: id, state: 'error', message: plain }]);
    } finally {
      wall.close();
    }
  });
});
