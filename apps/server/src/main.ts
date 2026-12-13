import { createServer } from 'node:http';
import { join } from 'node:path';
import {
  ClaudeAccountDirectory,
  ClaudeAccountUuids,
  ClaudeAuth,
  ClaudeLogins,
  EmbedHelper,
  GitHistoryProjectFolder,
  makeAccountUseCases,
  makeGithubSummaryUseCases,
  makeHistoryUseCases,
  SqliteTranscriptIndex,
  ClaudeQuotaFiles,
  CachedGithub,
  CommandChatSearch,
  GhCliGithub,
  GitCli,
  createDatabase,
  databaseLabel,
  listenOnSocket,
  peerApiFiles,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardSlotUseCases,
  makeUseCases,
  NodeFileSystem,
  RipgrepTextSearch,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import packageJson from '../package.json' with { type: 'json' };
import { AuthFile } from './auth/auth-file.ts';
import { UnixSocketAgentHostClient } from './agent-host/unix-socket-client.ts';
import { HostSummarizer } from './agent-host/host-summarizer.ts';
import { loadConfig } from './config.ts';
import { createApp } from './http/app.ts';
import { ChatActivityFeed, loadChatActivitySnapshot } from './http/chat-activity-feed.ts';
import { forwardingTaskEvents } from './agent-host/task-events.ts';
import { RealtimeHub } from './http/realtime-hub.ts';
import { PushNotifier } from './push/notifier.ts';
import { makeWebPushSender } from './push/web-push.ts';
import { createLogger } from './logger.ts';
import { HubLink, LinkedRequests } from './machines/hub-link.ts';
import { MachineLinks } from './machines/machine-links.ts';
import { PairingCodes } from './machines/pairing-codes.ts';
import { MachineRegistry } from './machines/registry.ts';
import { SelfUpdater } from './machines/self-update.ts';
import { LocalPeer } from './peer/local-peer.ts';
import { createPeerApi, writePeerSecret } from './peer/peer-api.ts';
import { PeerRelay } from './peer/relay.ts';
import { currentRelease } from './release.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

/** `systemd-run` arguments that run the search helper in its own scope under a memory limit. */
const searchHelperScope = (memoryMax: string | null): string[] =>
  memoryMax === null
    ? []
    : [
        'systemd-run',
        '--user',
        '--scope',
        '--quiet',
        '--collect',
        '--description=Modelboard search helper',
        `--property=MemoryMax=${memoryMax}`,
      ];

const main = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger(config);
  if (config.authMode === 'disabled') logger.warn('AUTH_MODE=disabled: the api is open to anyone');

  const database = createDatabase(config.database, {
    onPoolError: (err) => {
      logger.error({ err }, 'database connection error');
    },
  });
  await runMigrations(database);
  const { db } = database;

  const hub = new RealtimeHub();
  const host = new UnixSocketAgentHostClient({
    socketPath: config.agentHostSocket,
    fallbackModels: config.fallbackModels,
    logger,
    // Browsers may have missed host events; ending their streams makes them resync.
    onResync: () => {
      hub.close();
    },
  });
  const unsubscribeHost = host.subscribe((hostEvent) => {
    if ('board' in hostEvent) hub.publishBoard(hostEvent.board);
    else hub.publish(hostEvent.projectId, hostEvent.event);
  });
  const fs = new NodeFileSystem(config.homeDir);
  const accounts = new ClaudeAccountDirectory(config.claudeAccountCmd);
  const logins = new ClaudeLogins(config.claudeBin);
  const accountUseCases = makeAccountUseCases({
    accounts,
    auth: new ClaudeAuth(config.claudeBin),
    logins,
  });
  const historyIndex = new SqliteTranscriptIndex(config.historyIndexPath);
  const history = makeHistoryUseCases({
    index: historyIndex,
    semantic:
      config.searchHelperScript === null
        ? null
        : new EmbedHelper({
            script: config.searchHelperScript,
            hits: historyIndex,
            wrapper: searchHelperScope(config.searchHelperMemoryMax),
            log: (message) => {
              logger.warn(message);
            },
          }),
    projectFolders: new GitHistoryProjectFolder(),
    accounts,
    accountUuids: new ClaudeAccountUuids(),
    homeDir: config.homeDir,
    roots: config.historyRoots,
  });
  const repos = createRepositories(db, logger);
  const github = new CachedGithub(new GhCliGithub(config.ghBin));
  const tx = new KyselyTransactionRunner(database, logger);
  const useCases = makeUseCases({
    repos,
    tx,
    clock: systemClock,
    events: forwardingTaskEvents(hub, host, logger),
    boardEvents: hub,
    fs,
    accounts,
    chatSearch: new CommandChatSearch(config.chatSearchCmd),
    quota: new ClaudeQuotaFiles(config.quotaDir, { refreshCommand: config.quotaRefreshCmd }),
    textSearch: new RipgrepTextSearch(config.rgBin),
    github,
    transcripts: host,
    git: new GitCli(),
  });
  const boardSlots = makeBoardSlotUseCases({ repos, tx, events: hub });
  await useCases.projects.assignMissingKeys();
  const githubSummaries = makeGithubSummaryUseCases({
    repos,
    github,
    clock: systemClock,
    summarizer: new HostSummarizer(host, logger),
  });
  const release = currentRelease();
  const linked = new LinkedRequests();
  const machines = new MachineLinks({
    registry: new MachineRegistry(config.pairedMachinesFile, logger),
    release,
    logger,
  });
  const updater = new SelfUpdater({ release, logger });
  const hubLink = new HubLink({
    path: config.hubLinkFile,
    release: release.id,
    linked,
    logger,
    onOnline: (hubRelease) => {
      void updater.consider(hubRelease);
    },
  });
  const pushNotifier = new PushNotifier({
    hub,
    push: useCases.push,
    tasks: useCases.tasks,
    projects: useCases.projects,
    send: makeWebPushSender(() => useCases.push.vapidKeys(), config.pushSubject),
    logger,
  });
  pushNotifier.start();
  const peer = new LocalPeer(useCases.agents, host, logger);
  const app = createApp({
    accounts: accountUseCases,
    useCases,
    boardSlots,
    githubSummaries,
    history,
    hub,
    pushNotifier,
    chatActivity: new ChatActivityFeed(hub, loadChatActivitySnapshot(useCases), logger),
    host,
    meta: { homeDir: fs.homeDir, version: packageJson.version },
    auth: {
      mode: config.authMode,
      authFile: new AuthFile(config.authFile),
      linked,
    },
    machines,
    pairingCodes: new PairingCodes(),
    install: {
      script: join(release.dir, 'scripts/install.sh'),
      sourceArchive: release.sourceArchive,
    },
    hubLink,
    peer,
    logger,
    staticDir: config.staticDir,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info(
      { host: config.host, port: config.port, db: databaseLabel(config.database) },
      'listening',
    );
  });
  server.on('upgrade', machines.handleUpgrade);
  await hubLink.start(app);
  updater.start(() => hubLink.hubRelease());

  const peerFiles = peerApiFiles(config.agentHostSocket);
  const peerApi = createServer(
    createPeerApi(
      new PeerRelay({ agents: useCases.agents, local: peer, machines, hubLink }),
      await writePeerSecret(peerFiles.secret),
      logger,
    ),
  );
  await listenOnSocket(peerApi, peerFiles.socket);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const timer = setTimeout(() => {
      logger.error('shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    unsubscribeHost();
    updater.close();
    hubLink.close();
    machines.close();
    peerApi.close();
    logins.close();
    server.close((err) => {
      Promise.all([host.close(), db.destroy(), historyIndex.close()])
        .catch((closeErr: unknown) => {
          logger.error({ err: closeErr }, 'closing resources failed');
        })
        .finally(() => {
          process.exit(err ? 1 : 0);
        });
    });
    hub.close();
    server.closeIdleConnections();
  };
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
};

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
