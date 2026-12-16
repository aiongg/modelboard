import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '@modelboard/core';
import { pino } from 'pino';
import { afterEach, expect, it } from 'vitest';
import { loadConfig as loadHostConfig } from '../../agent-host/src/config.ts';
import { startAgentHost } from '../../agent-host/src/start.ts';
import { FakeRuntime } from '../../agent-host/test/fakes.ts';
import { loadConfig } from '../src/config.ts';
import { startServer } from '../src/start.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Resources that keep the event loop alive, by type. */
const activeResources = (): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const type of process.getActiveResourcesInfo()) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
};

it('starts the agent host and the API on a scratch database and stops both with nothing left open', async () => {
  // Short: unix socket paths are limited to about 100 bytes.
  const dir = mkdtempSync(join(tmpdir(), 'mb-start-'));
  dirs.push(dir);
  const missing = join(dir, 'missing');
  const shared = {
    DATABASE_PATH: join(dir, 'db.sqlite'),
    AGENT_HOST_SOCKET: join(dir, 'host.sock'),
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    CLAUDE_BIN: missing,
    CLAUDE_ACCOUNT_CMD: missing,
    CLAUDE_CONFIG_DIR: join(dir, 'claude'),
    GH_BIN: missing,
  };
  const logger = pino({ level: 'silent' });
  const before = activeResources();
  const database = createDatabase({ dialect: 'sqlite', path: shared.DATABASE_PATH });

  const host = await startAgentHost(
    loadHostConfig({
      ...shared,
      AGENT_SOCKETS_DIR: join(dir, 'agents'),
      WORKER_MODE: 'inprocess',
      PATH: process.env['PATH'],
    }),
    { logger, database, runtime: new FakeRuntime() },
  );
  const server = await startServer(
    {
      ...loadConfig({
        ...shared,
        HOST: '127.0.0.1',
        AUTH_MODE: 'disabled',
        XDG_CONFIG_HOME: join(dir, 'config'),
        QUOTA_DIR: join(dir, 'quota'),
        QUOTA_REFRESH_CMD: missing,
        MODELBOARD_HISTORY_DIR: join(dir, 'history'),
        SEARCH_HELPER: 'off',
      }),
      port: 0,
    },
    { logger, database, selfUpdate: false },
  );

  const health = await fetch(`http://127.0.0.1:${server.port}/api/health`);
  expect(await health.json()).toEqual({ status: 'ok' });

  await server.stop();
  await host.stop();
  await database.db.destroy();
  // Sockets closed by the other end leave the list a few turns of the event loop later.
  const left = (): string[] =>
    Object.entries(activeResources())
      .filter(([type, count]) => count > (before[type] ?? 0))
      .map(([type, count]) => `${type} ${String(count - (before[type] ?? 0))}`);
  const deadline = Date.now() + 2000;
  while (left().length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(left()).toEqual([]);
});
