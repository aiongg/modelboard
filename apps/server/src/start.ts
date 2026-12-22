import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { Logger } from 'pino';
import type { AppDatabase } from '@modelboard/core';
import {
  AesGcmSecretCipher,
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
  GhCliGithub,
  GitCli,
  createDatabase,
  databaseLabel,
  listenOnSocket,
  loadSecretKeyFile,
  makeMcpOAuthTokens,
  makeMcpServerUseCases,
  makeSecretUseCases,
  peerApiFiles,
  createRepositories,
  KyselyTransactionRunner,
  makeBoardSlotUseCases,
  makeProjectFolderUseCases,
  makeMachineImportUseCases,
  projectIoDeps,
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
import type { Config } from './config.ts';
import { createApp } from './http/app.ts';
import { ChatActivityFeed, loadChatActivitySnapshot } from './http/chat-activity-feed.ts';
import { forwardingBoardEvents, forwardingTaskEvents } from './agent-host/task-events.ts';
import { RealtimeHub } from './http/realtime-hub.ts';
import { PushNotifier } from './push/notifier.ts';
import { makeWebPushSender } from './push/web-push.ts';
import { createLogger } from './logger.ts';
import { HubLink, LinkedRequests } from './machines/hub-link.ts';
import type { HubLinkOptions } from './machines/hub-link.ts';
import { ConfigPush } from './machines/config-push.ts';
import { linkPortsOf } from './machines/link-io.ts';
import { MachineLinks } from './machines/machine-links.ts';
import { MachineMoves } from './machines/move.ts';
import { RunnerSwitch } from './machines/runner-switch.ts';
import { PairingCodes } from './machines/pairing-codes.ts';
import { MachineRegistry } from './machines/registry.ts';
import { SelfUpdater } from './machines/self-update.ts';
import { createInternalApi, writeInternalSecret } from './machines/internal-api.ts';
import { currentRelease } from './release.ts';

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

export interface StartServerOptions {
  /**
   * An open database, which stays open on `stop`; else one opened from `config.database`. The
   * API and agent host of one instance started in one process share it: on SQLite each would
   * otherwise block the whole process waiting on the other's write lock.
   */
  database?: AppDatabase;
  logger?: Logger;
  /**
   * Whether a machine updates itself to its hub's release (default true). Instances started in
   * tests turn it off.
   */
  selfUpdate?: boolean;
  /** Timings of this instance's link to a hub, as a machine; tests shorten them. */
  hubLink?: Pick<HubLinkOptions, 'heartbeatMs' | 'retryMs' | 'pollMs'>;
  /**
   * Stops this API for its service manager to start it again, after a switch of mode (`main`
   * exits with 75). Without it, a switch is refused: nothing would start the API again.
   */
  restart?: () => void;
  /**
   * Whether a newly paired machine moves to runner mode on its first link (default true). Tests
   * that set a machine up in instance mode turn it off.
   */
  moveNewMachines?: boolean;
}

export interface ServerInstance {
  /** The port it listens on: `config.port`, or the one chosen for port 0. */
  port: number;
  stop(): Promise<void>;
}

const listen = (app: ReturnType<typeof createApp>, port: number, host: string): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    const onError = (err: Error): void => {
      reject(err);
    };
    server.once('error', onError);
    server.once('listening', () => {
      server.off('error', onError);
      resolve(server);
    });
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });

export const startServer = async (
  config: Config,
  options: StartServerOptions = {},
): Promise<ServerInstance> => {
  const { selfUpdate = true } = options;
  const logger = options.logger ?? createLogger(config);
  if (config.authMode === 'disabled') logger.warn('AUTH_MODE=disabled: the api is open to anyone');

  // A refusal (wrong mode, owner or format) ends startup with its message, which never holds a key.
  const keyRing = await loadSecretKeyFile(config.secretKeyFile);
  logger.info({ path: config.secretKeyFile, keyId: keyRing.current.id }, 'secret key file loaded');
  const database =
    options.database ??
    createDatabase(config.database, {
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
  const localPorts = {
    fs,
    git: new GitCli(),
    github: new CachedGithub(new GhCliGithub(config.ghBin)),
    textSearch: new RipgrepTextSearch(config.rgBin),
  };
  const release = currentRelease();
  const linked = new LinkedRequests();
  const machines: MachineLinks = new MachineLinks({
    registry: new MachineRegistry(config.pairedMachinesFile, logger),
    release,
    logger,
    onUp: (machineId) => {
      moves.linkUp(machineId);
      configPush.snapshot(machineId).catch((err: unknown) => {
        logger.warn({ err, machine: machineId }, 'sending a machine its config failed');
      });
      useCases.projects.refreshRemotes(machineId).catch((err: unknown) => {
        logger.warn({ err, machine: machineId }, "reading a machine's git remotes failed");
      });
    },
  });
  // A machine's folders are read on the machine, over its link.
  const io = projectIoDeps(repos, (machineId) =>
    machineId === null ? localPorts : linkPortsOf(machines, machineId),
  );
  const tx = new KyselyTransactionRunner(database, logger);
  const events = forwardingTaskEvents(hub, host, logger);
  const useCases = makeUseCases({
    repos,
    tx,
    clock: systemClock,
    events,
    boardEvents: forwardingBoardEvents(hub, host, logger),
    ...io,
    accounts,
    quota: new ClaudeQuotaFiles(config.quotaDir, { refreshCommand: config.quotaRefreshCmd }),
    transcripts: host,
  });
  const boardSlots = makeBoardSlotUseCases({ repos, tx, clock: systemClock, events: hub });
  const projectFolders = makeProjectFolderUseCases({ repos, tx, events: hub });
  await useCases.projects.assignMissingKeys();
  await useCases.projects.joinNumberings().catch((err: unknown) => {
    logger.warn({ err }, 'joining machine projects to their repo’s numbering failed');
  });
  const githubSummaries = makeGithubSummaryUseCases({
    repos,
    io: io.io,
    clock: systemClock,
    summarizer: new HostSummarizer(host, logger),
  });
  const moves = new MachineMoves({
    links: machines,
    imports: makeMachineImportUseCases({ repos, tx, events }, useCases.projects.listProjects),
    projects: () => repos.projects.list(),
    stagingDir: config.dataDir,
    logger,
    moveNew: options.moveNewMachines ?? true,
  });
  await moves.recover().catch((err: unknown) => {
    logger.error({ err }, 'recovering an interrupted machine move failed');
  });
  // Runner mode (the hub runs this machine's tasks) is set by a file the move writes; the API
  // and the agent host read it at start.
  const runner = config.runnerModeFile !== null && existsSync(config.runnerModeFile);
  const modes = new RunnerSwitch({
    database,
    modeFile: config.runnerModeFile,
    runner,
    hostSocketPath: config.agentHostSocket,
    restart: options.restart ?? null,
    logger,
  });
  const configPush = new ConfigPush({ repos, machines, logger });
  configPush.watch(hub);
  const updater = selfUpdate ? new SelfUpdater({ release, logger }) : null;
  const hubLink = new HubLink({
    path: config.hubLinkFile,
    release: release.id,
    releaseTime: release.time,
    runner,
    linked,
    logger,
    ...options.hubLink,
    onOnline: (hubRelease) => {
      void updater?.consider(hubRelease);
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
  const secretUseCases = makeSecretUseCases({
    repos,
    clock: systemClock,
    cipher: new AesGcmSecretCipher(keyRing),
  });
  const app = createApp({
    accounts: accountUseCases,
    useCases,
    boardSlots,
    projectFolders,
    githubSummaries,
    history,
    hub,
    pushNotifier,
    secrets: secretUseCases,
    mcpServers: makeMcpServerUseCases({ repos, clock: systemClock, boardEvents: hub }),
    mcpOAuthTokens: makeMcpOAuthTokens({ repos, secrets: secretUseCases, clock: systemClock }),
    chatActivity: new ChatActivityFeed(hub, loadChatActivitySnapshot(useCases), logger),
    host,
    meta: { homeDir: fs.homeDir, version: packageJson.version },
    auth: {
      mode: config.authMode,
      authFile: new AuthFile(config.authFile),
      linked,
    },
    machines,
    moves,
    modes,
    pairingCodes: new PairingCodes(),
    install: {
      script: join(release.dir, 'scripts/install.sh'),
      sourceArchive: release.sourceArchive,
    },
    hubLink,
    updateAttempt: () => updater?.pending() ?? Promise.resolve(null),
    projectRepo: repos.projects,
    outbox: repos.outbox,
    hostSocketPath: config.agentHostSocket,
    runnerStore: { tx, clock: systemClock, projects: repos.projects, io: localPorts },
    logger,
    staticDir: config.staticDir,
  });

  const server = await listen(app, config.port, config.host);
  const { port } = server.address() as AddressInfo;
  logger.info({ host: config.host, port, db: databaseLabel(config.database) }, 'listening');
  server.on('upgrade', machines.handleUpgrade);
  await hubLink.start(app);
  updater?.start(() => hubLink.hubRelease());

  const internalFiles = peerApiFiles(config.agentHostSocket);
  const internalApi = createServer(
    createInternalApi(await writeInternalSecret(internalFiles.secret), logger, machines),
  );
  // Once closing, each answer ends its connection: the host polls over one keep-alive connection.
  internalApi.on('request', (_req, res) => {
    if (!internalApi.listening) res.setHeader('connection', 'close');
  });
  await listenOnSocket(internalApi, internalFiles.socket);

  let stopped: Promise<void> | null = null;
  const stop = async (): Promise<void> => {
    unsubscribeHost();
    configPush.close();
    updater?.close();
    hubLink.close();
    machines.close();
    logins.close();
    const closed = Promise.all([closeServer(server), closeServer(internalApi)]);
    hub.close();
    server.closeIdleConnections();
    internalApi.closeIdleConnections();
    try {
      await closed;
    } finally {
      await Promise.all([
        host.close(),
        options.database ? undefined : db.destroy(),
        historyIndex.close(),
      ]).catch((err: unknown) => {
        logger.error({ err }, 'closing resources failed');
      });
    }
  };
  return {
    port,
    stop: () => (stopped ??= stop()),
  };
};
