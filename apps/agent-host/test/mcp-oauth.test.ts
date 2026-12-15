import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpOAuthGrant, McpOAuthSecret } from '@modelboard/core';
import type { McpServer, McpServerStatus, ProjectId, Timestamp } from '@modelboard/shared';
import { McpProxy, sdkConnect } from '../src/mcp/proxy.ts';
import type { FakeOAuth } from './fake-oauth.ts';
import { startFakeOAuth } from './fake-oauth.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111' as ProjectId;
const OTHER_PROJECT = '22222222-2222-4222-8222-222222222222' as ProjectId;
const SECRET_ID = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-15T10:00:00.000Z' as Timestamp;
const at = (offsetMs: number) => new Date(Date.parse(NOW) + offsetMs).toISOString() as Timestamp;

let fake: FakeOAuth;
beforeEach(async () => {
  fake = await startFakeOAuth();
});
afterEach(async () => {
  await fake.close();
});

const row = (extra: Partial<McpServer> = {}): McpServer => ({
  id: crypto.randomUUID(),
  scope: { kind: 'all' },
  name: 'docs',
  transport: 'http',
  command: null,
  args: [],
  url: fake.mcpUrl,
  env: {},
  headers: {},
  auth: 'oauth',
  oauthSecretId: SECRET_ID,
  enabled: true,
  createdAt: NOW,
  updatedAt: NOW,
  ...extra,
});

/** A proxy over one OAuth server whose secret holds a finished sign-in expiring at `expiresAt`. */
const setup = (server: McpServer, expiresAt: Timestamp | null = at(3_600_000)) => {
  const { client, tokens } = fake.grant();
  const stored = new Map<string, McpOAuthSecret>([
    [
      SECRET_ID,
      { client, redirectUri: 'http://127.0.0.1:9/api/mcp/oauth/callback', tokens, expiresAt },
    ],
  ]);
  const saved: McpOAuthGrant[] = [];
  const logs: string[] = [];
  const statuses: McpServerStatus[] = [];
  let attempts = 0;
  const connect = sdkConnect();
  const proxy = new McpProxy({
    servers: () => Promise.resolve([server]),
    project: (id) => Promise.resolve({ id, path: '/work/app' }),
    resolve: () => Promise.resolve({ env: {}, headers: {} }),
    connect: (s, resolved, oauth) => {
      attempts += 1;
      return connect(s, resolved, oauth);
    },
    setStatus: (status) => {
      statuses.push(status);
      return Promise.resolve();
    },
    oauthTokens: {
      read: (id) => Promise.resolve(stored.get(id)),
      save: (_server, id, grant) => {
        saved.push(grant);
        const secret = { ...grant, expiresAt: at(3_600_000) };
        stored.set(id, secret);
        return Promise.resolve(secret);
      },
    },
    logger: pino({ level: 'debug' }, { write: (line: string) => logs.push(line) }),
    now: () => NOW,
  });
  return { proxy, tokens, saved, logs, statuses, attempts: () => attempts };
};

const refreshes = () => fake.tokenRequests.filter((r) => r.grantType === 'refresh_token');
const greet = (who: string) => ({ server: 'docs', tool: 'greet', arguments: { who } });

describe('McpProxy with an OAuth server', () => {
  it('refreshes once on a 401, also when two clients get it at once, and retries the call', async () => {
    const { proxy, tokens, saved, logs, statuses } = setup(row());
    expect((await proxy.toolsFor(PROJECT)).map((s) => s.name)).toEqual(['docs']);
    expect((await proxy.toolsFor(OTHER_PROJECT)).map((s) => s.name)).toEqual(['docs']);
    expect(refreshes()).toHaveLength(0);

    fake.expireAccessTokens();
    const [a, b] = await Promise.all([
      proxy.call(PROJECT, greet('Ed')),
      proxy.call(OTHER_PROJECT, greet('Al')),
    ]);
    expect(a).toEqual({ text: 'hello Ed' });
    expect(b).toEqual({ text: 'hello Al' });
    expect(refreshes()).toEqual([{ grantType: 'refresh_token', resource: fake.mcpUrl }]);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.tokens.access_token).not.toBe(tokens.access_token);
    expect(statuses.every((s) => s.state === 'connected')).toBe(true);
    const visible = logs.join('') + JSON.stringify(statuses);
    for (const value of [tokens.access_token, tokens.refresh_token]) {
      expect(visible).not.toContain(value);
    }
    await proxy.close();
  });

  it('refreshes a token about to expire before using it', async () => {
    const { proxy } = setup(row(), at(30_000));
    expect((await proxy.toolsFor(PROJECT)).map((s) => s.name)).toEqual(['docs']);
    expect(refreshes()).toHaveLength(1);
    await proxy.close();
  });

  it('needs a sign-in and leaves the tools out when the refresh fails', async () => {
    const { proxy, statuses } = setup(row());
    expect(await proxy.toolsFor(PROJECT)).toHaveLength(1);

    fake.expireAccessTokens();
    fake.refuseRefresh = true;
    const result = await proxy.call(PROJECT, greet('Ed'));
    expect(result.isError).toBe(true);
    expect(statuses.at(-1)).toMatchObject({ state: 'needs_sign_in', message: null });
    expect(await proxy.toolsFor(PROJECT)).toEqual([]);
    expect(refreshes()).toHaveLength(1);
    await proxy.close();
  });

  it('needs a sign-in without connecting when the server has no tokens', async () => {
    const { proxy, statuses, attempts } = setup(row({ oauthSecretId: null }));
    expect(await proxy.toolsFor(PROJECT)).toEqual([]);
    expect(attempts()).toBe(0);
    expect(statuses).toMatchObject([{ state: 'needs_sign_in', message: null }]);
    await proxy.close();
  });
});
