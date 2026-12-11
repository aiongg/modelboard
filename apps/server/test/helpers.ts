import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repositories } from '@modelboard/core';
import {
  CommandChatSearch,
  NO_GITHUB,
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
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { createApp } from '../src/http/app.ts';
import { ChatActivityFeed } from '../src/http/chat-activity-feed.ts';
import { RealtimeHub } from '../src/http/realtime-hub.ts';

export interface TestApp {
  app: Express;
  hub: RealtimeHub;
  /** A temporary home directory with a `proj` folder. */
  home: string;
  /** Where the password file goes in `password` auth mode (absent until a test writes it). */
  authFile: string;
  /** Path of the transcript search command; absent until a test writes it. */
  chatSearchCmd: string;
  /** For writing what only the agent host writes, e.g. an agent's Claude session id. */
  repos: Repositories;
  close: () => Promise<void>;
}

export const buildTestApp = async (
  authMode: 'disabled' | 'password' = 'disabled',
  staticDir?: string,
): Promise<TestApp> => {
  const home = mkdtempSync(join(tmpdir(), 'modelboard-api-'));
  const authFile = join(home, '.config', 'modelboard', 'auth.json');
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
    textSearch: new RipgrepTextSearch(),
    github: NO_GITHUB,
    transcripts: NO_TRANSCRIPTS,
    git: NO_GIT,
  });
  const logger = pino({ level: 'silent' });
  const app = createApp({
    useCases,
    hub,
    chatActivity: new ChatActivityFeed(hub, useCases.agents.listChatActivity, logger, 10),
    host: new UnavailableAgentHostClient(FALLBACK_MODELS),
    meta: { homeDir: fs.homeDir, version: 'test' },
    auth: { mode: authMode, authFile: new AuthFile(authFile) },
    logger,
    staticDir,
  });
  return {
    app,
    hub,
    home: fs.homeDir,
    authFile,
    chatSearchCmd,
    repos,
    close: async () => {
      hub.close();
      await db.destroy();
      rmSync(home, { recursive: true, force: true });
    },
  };
};
