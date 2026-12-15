import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  BoardEvent,
  McpServerStatus,
  ProjectId,
  SetMcpServerInput,
  Timestamp,
} from '@modelboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AesGcmSecretCipher,
  createRepositories,
  loadSecretKeyFile,
  makeMcpServerUseCases,
  makeSecretUseCases,
  MissingSecretError,
  resolveMcpServerSecrets,
  systemClock,
} from '../src/index.ts';
import { openTestDatabase, testDialects } from './database.ts';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mcp-servers-test-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const PROJECT = randomUUID() as ProjectId;
const OTHER_PROJECT = randomUUID() as ProjectId;

const http = (patch: Partial<SetMcpServerInput> = {}): SetMcpServerInput => ({
  projectId: null,
  name: 'docs',
  transport: 'http',
  command: null,
  args: [],
  url: 'https://mcp.example.test/mcp',
  env: {},
  headers: {},
  auth: 'none',
  oauthSecretId: null,
  enabled: true,
  ...patch,
});

describe.each(testDialects)('MCP server use cases (%s)', (dialect) => {
  const setup = async () => {
    const database = await openTestDatabase(dialect);
    const repos = createRepositories(database.db);
    const events: BoardEvent[] = [];
    const servers = makeMcpServerUseCases({
      repos,
      clock: systemClock,
      boardEvents: { publishBoard: (e) => events.push(e) },
    });
    const secrets = makeSecretUseCases({
      repos,
      clock: systemClock,
      cipher: new AesGcmSecretCipher(await loadSecretKeyFile(join(dir, `key-${randomUUID()}`))),
    });
    return { database, servers, secrets, events };
  };

  it('stores a server, keeps created_at on a retry, and publishes a change per write', async () => {
    const { database, servers, events } = await setup();
    const id = randomUUID();
    const input = http({
      headers: { Authorization: 'Bearer x', 'X-Key': { secret: 'DOCS_KEY' } },
    });
    await servers.set(id, input);
    const first = await servers.list();
    await servers.set(id, input);
    const second = await servers.list();
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ id, ...input, enabled: true });
    expect(second[0]?.createdAt).toBe(first[0]?.createdAt);
    expect(events).toEqual([
      { type: 'mcp_servers.changed', projectId: null },
      { type: 'mcp_servers.changed', projectId: null },
    ]);
    await servers.remove(id);
    await servers.remove(id);
    expect(await servers.list()).toEqual([]);
    expect(events).toHaveLength(3);
    await database.close();
  });

  it('round-trips a stdio server with args, env and enabled=false', async () => {
    const { database, servers } = await setup();
    const id = randomUUID();
    const input = http({
      projectId: PROJECT,
      name: 'local',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'some-mcp', '--flag'],
      url: null,
      env: { TOKEN: { secret: 'LOCAL_TOKEN' }, MODE: 'fast' },
      auth: 'api_key',
      enabled: false,
    });
    await servers.set(id, input);
    expect(await servers.list()).toEqual([expect.objectContaining({ id, ...input })]);
    await database.close();
  });

  it('lets a project server hide the global one of the same name', async () => {
    const { database, servers } = await setup();
    const globalDocs = randomUUID();
    const projectDocs = randomUUID();
    const globalOther = randomUUID();
    const otherProjectDocs = randomUUID();
    await servers.set(globalDocs, http({ name: 'docs' }));
    await servers.set(globalOther, http({ name: 'search' }));
    await servers.set(projectDocs, http({ name: 'docs', projectId: PROJECT }));
    await servers.set(otherProjectDocs, http({ name: 'docs', projectId: OTHER_PROJECT }));
    const ids = async (p?: ProjectId) => (await servers.list(p)).map((s) => s.id);
    expect(await ids(PROJECT)).toEqual([projectDocs, globalOther]);
    expect(await ids(OTHER_PROJECT)).toEqual([otherProjectDocs, globalOther]);
    expect(await ids(randomUUID() as ProjectId)).toEqual([globalDocs, globalOther]);
    expect(await ids()).toHaveLength(4);
    await database.close();
  });

  it('stores a status only when it changes, and drops it with its server', async () => {
    const { database, servers, events } = await setup();
    const id = randomUUID();
    await servers.set(id, http({ projectId: PROJECT }));
    events.length = 0;
    const status = (patch: Partial<McpServerStatus> = {}): McpServerStatus => ({
      serverId: id,
      state: 'error',
      message: 'connection refused',
      checkedAt: new Date().toISOString() as Timestamp,
      ...patch,
    });
    const first = status();
    await servers.setStatus(first);
    await servers.setStatus(status({ checkedAt: '2030-01-01T00:00:00.000Z' as Timestamp }));
    await servers.setStatus(status({ serverId: randomUUID() }));
    expect(await servers.statuses()).toEqual([first]);
    expect(events).toEqual([{ type: 'mcp_servers.changed', projectId: PROJECT }]);
    const connected = status({ state: 'connected', message: null });
    await servers.setStatus(connected);
    expect(await servers.statuses()).toEqual([connected]);
    expect(events).toHaveLength(2);
    await servers.remove(id);
    expect(await servers.statuses()).toEqual([]);
    await database.close();
  });

  it('refuses a second server with the same name in a scope', async () => {
    const { database, servers } = await setup();
    await servers.set(randomUUID(), http());
    await expect(servers.set(randomUUID(), http())).rejects.toThrow(/conflicts/);
    await servers.set(randomUUID(), http({ projectId: PROJECT }));
    await database.close();
  });

  it('resolves secret references project first, then global', async () => {
    const { database, servers, secrets } = await setup();
    await secrets.set(randomUUID(), {
      projectId: null,
      name: 'KEY',
      kind: 'value',
      value: 'g-key',
    });
    await secrets.set(randomUUID(), {
      projectId: null,
      name: 'ONLY_G',
      kind: 'value',
      value: 'g-only',
    });
    await secrets.set(randomUUID(), {
      projectId: PROJECT,
      name: 'KEY',
      kind: 'value',
      value: 'p-key',
    });
    const id = randomUUID();
    await servers.set(
      id,
      http({
        headers: { Authorization: 'Bearer lit', 'X-Key': { secret: 'KEY' } },
        env: { A: { secret: 'ONLY_G' }, B: 'plain' },
      }),
    );
    const [server] = await servers.list();
    if (!server) throw new Error('no server');
    const inProject = await resolveMcpServerSecrets(server, PROJECT, (...a) =>
      secrets.reveal(...a),
    );
    expect(inProject).toEqual({
      headers: { Authorization: 'Bearer lit', 'X-Key': 'p-key' },
      env: { A: 'g-only', B: 'plain' },
    });
    const elsewhere = await resolveMcpServerSecrets(server, OTHER_PROJECT, (...a) =>
      secrets.reveal(...a),
    );
    expect(elsewhere.headers['X-Key']).toBe('g-key');
    await database.close();
  });

  it('names a missing secret in the error and leaks no other value', async () => {
    const { database, servers, secrets } = await setup();
    await secrets.set(randomUUID(), {
      projectId: null,
      name: 'HAVE',
      kind: 'value',
      value: 'sekrit-value',
    });
    await servers.set(
      randomUUID(),
      http({ headers: { A: { secret: 'HAVE' }, B: { secret: 'MISSING_KEY' } } }),
    );
    const [server] = await servers.list();
    if (!server) throw new Error('no server');
    const err = await resolveMcpServerSecrets(server, PROJECT, (...a) =>
      secrets.reveal(...a),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MissingSecretError);
    expect((err as Error).message).toContain('"MISSING_KEY"');
    expect((err as Error).message).toContain('"docs"');
    expect((err as Error).message).not.toContain('sekrit-value');
    await database.close();
  });
});
