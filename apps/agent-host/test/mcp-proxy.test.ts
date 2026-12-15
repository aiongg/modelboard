import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer as FakeUpstream } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ResolvedMcpServer } from '@modelboard/core';
import type { McpServer, McpServerStatus, ProjectId, Timestamp } from '@modelboard/shared';
import { McpProxy, sdkConnect } from '../src/mcp/proxy.ts';
import { proxiedMcpServer } from '../src/runtime/claude-agent-sdk-runtime.ts';
import type { ProxiedMcpServer } from '../src/tools/mcp.ts';
import { forwardedMcpServers } from '../src/tools/mcp.ts';

const SECRET = 'tok-very-secret-123';
const PROJECT = '11111111-1111-4111-8111-111111111111' as ProjectId;
const NOW = '2026-12-15T10:00:00.000Z' as Timestamp;

const row = (name: string, extra: Partial<McpServer> = {}): McpServer => ({
  id: crypto.randomUUID(),
  scope: { kind: 'all' },
  name,
  transport: 'http',
  command: null,
  args: [],
  url: 'http://upstream.invalid/mcp',
  env: {},
  headers: { Authorization: { secret: 'tok' } },
  auth: 'api_key',
  oauthSecretId: null,
  enabled: true,
  createdAt: NOW,
  updatedAt: NOW,
  ...extra,
});

/** An in-process upstream with one tool that records the arguments it gets. */
const fakeUpstream = () => {
  const calls: unknown[] = [];
  const server = new FakeUpstream({ name: 'fake', version: '1' });
  server.registerTool(
    'greet',
    { description: 'Greets', inputSchema: { who: z.string() } },
    ({ who }) => {
      calls.push(who);
      return { content: [{ type: 'text', text: `hello ${who}` }] };
    },
  );
  return { server, calls };
};

const setup = (
  servers: McpServer[],
  broken: ReadonlySet<string> = new Set(),
  pending: () => McpServer[] = () => [],
) => {
  const logs: string[] = [];
  const logger = pino({ level: 'debug' }, { write: (line: string) => logs.push(line) });
  const statuses: McpServerStatus[] = [];
  const resolvedSeen: ResolvedMcpServer[] = [];
  const upstream = fakeUpstream();
  const proxy = new McpProxy({
    servers: () => Promise.resolve(servers),
    project: (id) => Promise.resolve({ id, path: '/work/app' }),
    resolve: (_server, _project) =>
      Promise.resolve({ env: {}, headers: { Authorization: `Bearer ${SECRET}` } }),
    pendingChecks: () => Promise.resolve(pending()),
    connect: sdkConnect(async (server, resolved) => {
      resolvedSeen.push(resolved);
      if (broken.has(server.name)) {
        throw new Error(
          `cannot reach ${server.url ?? ''} with ${resolved.headers['Authorization']}`,
        );
      }
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await upstream.server.connect(serverSide);
      return clientSide;
    }),
    setStatus: (status) => {
      statuses.push(status);
      return Promise.resolve();
    },
    logger,
    now: () => NOW,
  });
  return { proxy, logs, statuses, resolvedSeen, upstream };
};

describe('McpProxy', () => {
  it('offers the tools of in-scope servers, forwards calls and keeps secrets upstream', async () => {
    const { proxy, logs, statuses, resolvedSeen, upstream } = setup([
      row('notes'),
      row('off', { enabled: false }),
    ]);

    const servers = await proxy.toolsFor(PROJECT);
    expect(servers.map((s) => s.name)).toEqual(['notes']);
    expect(servers[0]?.tools.map((t) => t.name)).toEqual(['greet']);
    expect(servers[0]?.tools[0]?.inputSchema).toMatchObject({ type: 'object' });

    const outcome = await proxy.call(PROJECT, {
      server: 'notes',
      tool: 'greet',
      arguments: { who: 'Ed' },
    });
    expect(outcome).toEqual({ text: 'hello Ed' });
    expect(upstream.calls).toEqual(['Ed']);

    expect(resolvedSeen[0]?.headers['Authorization']).toBe(`Bearer ${SECRET}`);
    const visible = JSON.stringify({ servers, outcome, logs, statuses });
    expect(visible).not.toContain(SECRET);
    expect(statuses.at(-1)).toMatchObject({ state: 'connected', message: null });
    await proxy.close();
  });

  it('leaves out a server that fails to connect and records why, without the secret', async () => {
    const { proxy, logs, statuses } = setup([row('good'), row('bad')], new Set(['bad']));

    const servers = await proxy.toolsFor(PROJECT);
    expect(servers.map((s) => s.name)).toEqual(['good']);
    const failed = statuses.find((s) => s.state === 'error');
    expect(failed?.message).toContain('cannot reach');
    expect(JSON.stringify({ logs, statuses })).not.toContain(SECRET);
    expect(logs.join('')).toContain('bad');

    const result = await proxy.call(PROJECT, { server: 'bad', tool: 'greet', arguments: {} });
    expect(result.isError).toBe(true);
    await proxy.close();
  });
});

describe('McpProxy status checks', () => {
  it('connects to a server waiting for a check and replaces its stale status', async () => {
    const stale = row('notes', { auth: 'api_key' });
    const { proxy, statuses } = setup([stale], new Set(), () => [stale]);
    await proxy.runChecks();
    expect(statuses).toMatchObject([{ serverId: stale.id, state: 'connected', message: null }]);
    await proxy.close();
  });

  it('records the error of a server that fails its check', async () => {
    const bad = row('bad');
    const { proxy, statuses } = setup([bad], new Set(['bad']), () => [bad]);
    await proxy.runChecks();
    expect(statuses).toMatchObject([{ serverId: bad.id, state: 'error' }]);
    await proxy.close();
  });
});

describe('proxied servers in a session', () => {
  it('serves the upstream schemas and forwards calls through the host', async () => {
    const forwarded: unknown[] = [];
    const servers = await forwardedMcpServers(
      (name, args) => {
        forwarded.push({ name, args });
        return Promise.resolve(
          name === '__mcp_tools'
            ? {
                text: JSON.stringify({
                  servers: [
                    {
                      name: 'notes',
                      tools: [
                        {
                          name: 'greet',
                          description: 'Greets',
                          inputSchema: {
                            type: 'object',
                            properties: { who: { type: 'string', pattern: '^[A-Z]' } },
                          },
                        },
                      ],
                    },
                    { name: 'modelboard', tools: [{ name: 'x', inputSchema: {} }] },
                  ],
                }),
              }
            : { text: 'hello Ed' },
        );
      },
      () => 0,
    );
    expect(servers.map((s) => s.name)).toEqual(['notes']);

    const first: ProxiedMcpServer | undefined = servers[0];
    if (!first) throw new Error('no server');
    const sdk = proxiedMcpServer(first);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await sdk.instance.connect(serverSide);
    const client = new Client({ name: 't', version: '1' });
    await client.connect(clientSide);

    const listed = await client.listTools();
    expect(listed.tools[0]?.inputSchema).toMatchObject({
      type: 'object',
      properties: { who: { type: 'string', pattern: '^[A-Z]' } },
    });
    const result = await client.callTool({ name: 'greet', arguments: { who: 'Ed' } });
    expect(result.content).toEqual([{ type: 'text', text: 'hello Ed' }]);
    expect(forwarded.at(-1)).toEqual({
      name: '__mcp_call',
      args: { server: 'notes', tool: 'greet', arguments: { who: 'Ed' } },
    });
  });

  it('offers nothing when the host does not know the proxy', async () => {
    const servers = await forwardedMcpServers(
      () =>
        Promise.resolve({ text: 'This agent host has no tool named __mcp_tools.', isError: true }),
      () => 0,
    );
    expect(servers).toEqual([]);
  });
});
