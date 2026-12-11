import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { get } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Repositories } from '@modelboard/core';
import {
  ClaudeAccountUuids,
  CommandChatSearch,
  GitProjectFolder,
  makeHistoryUseCases,
  SqliteTranscriptIndex,
  NO_GITHUB,
  NO_QUOTA,
  NO_TRANSCRIPTS,
  NO_GIT,
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NodeFileSystem,
  RipgrepTextSearch,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import { FALLBACK_MODELS } from '@modelboard/shared';
import type { Express } from 'express';
import { pino } from 'pino';
import { AuthFile } from '../src/auth/auth-file.ts';
import { MachineTokenFile } from '../src/auth/machine-token.ts';
import { MachinesFile } from '../src/machines/machines-file.ts';
import type { AgentHostClient } from '../src/agent-host/client.ts';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { createApp } from '../src/http/app.ts';
import { ChatActivityFeed, loadChatActivitySnapshot } from '../src/http/chat-activity-feed.ts';
import { RealtimeHub } from '../src/http/realtime-hub.ts';

export interface TestApp {
  app: Express;
  hub: RealtimeHub;
  /** A temporary home directory with a `proj` folder. */
  home: string;
  /** Where the password file goes in `password` auth mode (absent until a test writes it). */
  authFile: string;
  /** This instance's machine token (absent until a test writes it). */
  tokenFile: string;
  /** The machines this instance passes through to (absent until a test writes it). */
  machinesFile: string;
  /** Path of the transcript search command; absent until a test writes it. */
  chatSearchCmd: string;
  /** Where the transcript index is read from (absent until a test writes it). */
  historyIndexPath: string;
  /** For writing what only the agent host writes, e.g. an agent's Claude session id. */
  repos: Repositories;
  close: () => Promise<void>;
}

export const buildTestApp = async (
  authMode: 'disabled' | 'password' = 'disabled',
  staticDir?: string,
  host: AgentHostClient = new UnavailableAgentHostClient(FALLBACK_MODELS),
): Promise<TestApp> => {
  const home = mkdtempSync(join(tmpdir(), 'modelboard-api-'));
  const authFile = join(home, '.config', 'modelboard', 'auth.json');
  const tokenFile = join(home, '.config', 'modelboard', 'machine-token');
  const machinesFile = join(home, '.config', 'modelboard', 'machines.json');
  mkdirSync(join(home, 'proj'));
  const db = createDatabase(':memory:');
  await runMigrations(db);
  const hub = new RealtimeHub();
  const fs = new NodeFileSystem(home);
  const chatSearchCmd = join(home, 'chat-search');
  const repos = createRepositories(db);
  const useCases = makeUseCases({
    repos,
    tx: new KyselyTransactionRunner(db),
    clock: systemClock,
    events: hub,
    fs,
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    chatSearch: new CommandChatSearch(chatSearchCmd),
    quota: NO_QUOTA,
    textSearch: new RipgrepTextSearch(),
    github: NO_GITHUB,
    transcripts: NO_TRANSCRIPTS,
    git: NO_GIT,
  });
  const historyIndexPath = join(home, 'history', 'index.db');
  const historyIndex = new SqliteTranscriptIndex(historyIndexPath);
  const history = makeHistoryUseCases({
    index: historyIndex,
    semantic: null,
    projects: new GitProjectFolder(),
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    accountUuids: new ClaudeAccountUuids(),
    homeDir: home,
    roots: [],
  });
  const logger = pino({ level: 'silent' });
  const app = createApp({
    useCases,
    history,
    hub,
    chatActivity: new ChatActivityFeed(hub, loadChatActivitySnapshot(useCases), logger, 10),
    host,
    meta: { homeDir: fs.homeDir, version: 'test' },
    auth: {
      mode: authMode,
      authFile: new AuthFile(authFile),
      tokenFile: new MachineTokenFile(tokenFile),
    },
    machines: new MachinesFile(machinesFile, home, logger),
    logger,
    staticDir,
  });
  return {
    app,
    hub,
    home: fs.homeDir,
    authFile,
    tokenFile,
    machinesFile,
    chatSearchCmd,
    historyIndexPath,
    repos,
    close: async () => {
      hub.close();
      await historyIndex.close();
      await db.destroy();
      rmSync(home, { recursive: true, force: true });
    },
  };
};

/** Collects SSE `data:` payloads from a live server until `done` returns true. */
export const readEvents = (server: Server, path: string, headers: Record<string, string> = {}) => {
  const { port } = server.address() as AddressInfo;
  const events: unknown[] = [];
  let received: Record<string, unknown> = {};
  const ready = new Promise<() => void>((resolve, reject) => {
    const req = get({ port, path, headers: { 'Accept-Encoding': 'gzip', ...headers } }, (res) => {
      received = res.headers;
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
  return { ready, events, headers: () => received };
};

export const waitFor = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
};
