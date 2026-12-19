import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { get } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import type { Repositories } from '@modelboard/core';
import {
  ClaudeAccountUuids,
  ClaudeAuth,
  ClaudeLogins,
  GitHistoryProjectFolder,
  makeAccountUseCases,
  makeGithubSummaryUseCases,
  makeHistoryUseCases,
  SqliteTranscriptIndex,
  NO_GITHUB,
  NO_QUOTA,
  NO_TRANSCRIPTS,
  AesGcmSecretCipher,
  NO_GIT,
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardSlotUseCases,
  makeProjectFolderUseCases,
  makeMachineImportUseCases,
  loadSecretKeyFile,
  localIoDeps,
  makeMcpOAuthTokens,
  makeMcpServerUseCases,
  makeSecretUseCases,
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
import { PushNotifier } from '../src/push/notifier.ts';
import { HubLink, LinkedRequests } from '../src/machines/hub-link.ts';
import { MachineLinks } from '../src/machines/machine-links.ts';
import { MachineMoves } from '../src/machines/move.ts';
import { RunnerSwitch } from '../src/machines/runner-switch.ts';
import { PairingCodes } from '../src/machines/pairing-codes.ts';
import { MachineRegistry } from '../src/machines/registry.ts';
import type { AgentHostClient } from '../src/agent-host/client.ts';
import { UnavailableAgentHostClient } from '../src/agent-host/unavailable-client.ts';
import { createApp } from '../src/http/app.ts';
import type { AppDeps } from '../src/http/app.ts';
import type { InstallFiles } from '../src/http/pairing.ts';
import { ChatActivityFeed, loadChatActivitySnapshot } from '../src/http/chat-activity-feed.ts';
import { RealtimeHub } from '../src/http/realtime-hub.ts';
import { createInternalApi } from '../src/machines/internal-api.ts';

const repoRoot = resolve(import.meta.dirname, '../../..');

/** The internal api's secret in every test app. */
export const INTERNAL_SECRET = 'test-internal-secret';

export interface TestApp {
  app: Express;
  hub: RealtimeHub;
  /** Notifications the app tried to send. */
  pushed: { endpoint: string; payload: string }[];
  /** A temporary home directory with a `proj` folder. */
  home: string;
  /** Where the password file goes in `password` auth mode (absent until a test writes it). */
  authFile: string;
  /** As a hub: the machines paired with this instance. */
  machines: MachineLinks;
  /** As a machine: the link to its hub. */
  hubLink: HubLink;
  /** Where the hub link is kept (absent until this instance pairs with a hub). */
  hubLinkFile: string;
  /** Path of the transcript search command; absent until a test writes it. */
  /** Where the transcript index is read from (absent until a test writes it). */
  historyIndexPath: string;
  /** For writing what only the agent host writes, e.g. an agent's Claude session id. */
  repos: Repositories;
  /** The internal api, as the agent host on this computer calls it with `INTERNAL_SECRET`. */
  internalApi: Express;
  close: () => Promise<void>;
}

export const buildTestApp = async (
  authMode: 'disabled' | 'password' = 'disabled',
  staticDir?: string,
  host: AgentHostClient = new UnavailableAgentHostClient(FALLBACK_MODELS),
  link: {
    heartbeatMs?: number;
    retryMs?: { min: number; max: number };
    pollMs?: number;
    /** This instance's release time, as a hub and as a machine. */
    releaseTime?: number;
  } = {},
  install: InstallFiles = { script: join(repoRoot, 'scripts/install.sh'), sourceArchive: null },
  extra: Partial<AppDeps> = {},
): Promise<TestApp> => {
  const home = mkdtempSync(join(tmpdir(), 'modelboard-api-'));
  const authFile = join(home, '.config', 'modelboard', 'auth.json');
  const hubLinkFile = join(home, '.config', 'modelboard', 'hub-link.json');
  mkdirSync(join(home, 'proj'));
  const database = createDatabase({ dialect: 'sqlite', path: ':memory:' });
  const { db } = database;
  await runMigrations(database);
  const hub = new RealtimeHub();
  const fs = new NodeFileSystem(home);
  const repos = createRepositories(db);
  const tx = new KyselyTransactionRunner({ db, dialect: 'sqlite' });
  const ports = {
    fs,
    git: NO_GIT,
    github: NO_GITHUB,
    textSearch: new RipgrepTextSearch(),
  };
  const io = localIoDeps(repos, ports);
  const useCases = makeUseCases({
    repos,
    tx,
    clock: systemClock,
    events: hub,
    boardEvents: hub,
    ...io,
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    quota: NO_QUOTA,
    transcripts: NO_TRANSCRIPTS,
  });
  const historyIndexPath = join(home, 'history', 'index.db');
  const historyIndex = new SqliteTranscriptIndex(historyIndexPath);
  const history = makeHistoryUseCases({
    index: historyIndex,
    semantic: null,
    projectFolders: new GitHistoryProjectFolder(),
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve(home) },
    accountUuids: new ClaudeAccountUuids(),
    homeDir: home,
    roots: [],
  });
  const logger = pino({ level: 'silent' });
  const linked = new LinkedRequests();
  const release = `test-${home.slice(-6)}`;
  const machines = new MachineLinks({
    registry: new MachineRegistry(
      join(home, '.config', 'modelboard', 'paired-machines.json'),
      logger,
    ),
    release: { id: release, time: link.releaseTime ?? null },
    logger,
    ...(link.heartbeatMs !== undefined && { heartbeatMs: link.heartbeatMs }),
  });
  const hubLink = new HubLink({ path: hubLinkFile, release, linked, logger, ...link });
  const accounts = makeAccountUseCases({
    accounts: {
      list: () => Promise.resolve([]),
      configDir: () => Promise.resolve(home),
      add: () => Promise.resolve(),
      refresh: () => undefined,
    },
    auth: new ClaudeAuth(join(home, 'no-claude')),
    logins: new ClaudeLogins(join(home, 'no-claude')),
  });
  const pushed: { endpoint: string; payload: string }[] = [];
  const pushNotifier = new PushNotifier({
    hub,
    push: useCases.push,
    tasks: useCases.tasks,
    projects: useCases.projects,
    send: (target, payload) => {
      pushed.push({ endpoint: target.endpoint, payload });
      return Promise.resolve('sent');
    },
    logger,
  });
  const secrets = makeSecretUseCases({
    repos,
    clock: systemClock,
    cipher: new AesGcmSecretCipher(await loadSecretKeyFile(join(home, 'secret.key'))),
  });
  const app = createApp({
    useCases,
    boardSlots: makeBoardSlotUseCases({ repos, tx, clock: systemClock, events: hub }),
    projectFolders: makeProjectFolderUseCases({ repos, tx, events: hub }),
    githubSummaries: makeGithubSummaryUseCases({
      repos,
      io: io.io,
      clock: systemClock,
      summarizer: {
        summarize: () => Promise.resolve({ ok: false, message: 'No model in tests' }),
      },
    }),
    history,
    accounts,
    hub,
    pushNotifier,
    secrets,
    mcpServers: makeMcpServerUseCases({ repos, clock: systemClock, boardEvents: hub }),
    mcpOAuthTokens: makeMcpOAuthTokens({ repos, secrets, clock: systemClock }),
    chatActivity: new ChatActivityFeed(hub, loadChatActivitySnapshot(useCases), logger, 10),
    host,
    meta: { homeDir: fs.homeDir, version: 'test' },
    auth: {
      mode: authMode,
      authFile: new AuthFile(authFile),
      linked,
    },
    machines,
    moves: new MachineMoves({
      links: machines,
      imports: makeMachineImportUseCases(
        { repos, tx, events: hub },
        useCases.projects.listProjects,
      ),
      projects: () => repos.projects.list(),
      stagingDir: home,
      logger,
    }),
    modes: new RunnerSwitch({
      database,
      modeFile: join(home, 'runner-mode'),
      runner: false,
      hostSocketPath: '/nonexistent-host.sock',
      restart: null,
      logger,
    }),
    pairingCodes: new PairingCodes(),
    install,
    hubLink,
    projectRepo: repos.projects,
    outbox: repos.outbox,
    hostSocketPath: '/nonexistent-host.sock',
    runnerStore: { tx, clock: systemClock, projects: repos.projects, io: ports },
    logger,
    staticDir,
    ...extra,
  });
  await hubLink.start(app);
  return {
    app,
    hub,
    pushed,
    home: fs.homeDir,
    authFile,
    machines,
    hubLink,
    hubLinkFile,
    historyIndexPath,
    repos,
    internalApi: createInternalApi(INTERNAL_SECRET, logger, machines),
    close: async () => {
      hubLink.close();
      machines.close();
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
