import {
  ClaudeAccountDirectory,
  ClaudeAccountUuids,
  EmbedHelper,
  GitProjectFolder,
  makeHistoryUseCases,
  SqliteTranscriptIndex,
  ClaudeQuotaFiles,
  CachedGithub,
  CommandChatSearch,
  GhCliGithub,
  GitCli,
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NodeFileSystem,
  RipgrepTextSearch,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import packageJson from '../package.json' with { type: 'json' };
import { AuthFile } from './auth/auth-file.ts';
import { MachineTokenFile } from './auth/machine-token.ts';
import { UnixSocketAgentHostClient } from './agent-host/unix-socket-client.ts';
import { loadConfig } from './config.ts';
import { createApp } from './http/app.ts';
import { ChatActivityFeed, loadChatActivitySnapshot } from './http/chat-activity-feed.ts';
import { RealtimeHub } from './http/realtime-hub.ts';
import { createLogger } from './logger.ts';
import { MachinesFile } from './machines/machines-file.ts';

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

  const db = createDatabase(config.databasePath);
  await runMigrations(db);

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
  const unsubscribeHost = host.subscribe(({ workspaceId, event }) => {
    hub.publish(workspaceId, event);
  });
  const fs = new NodeFileSystem(config.homeDir);
  const accounts = new ClaudeAccountDirectory(config.claudeAccountCmd);
  const historyIndex = new SqliteTranscriptIndex(config.historyIndexPath);
  const history = makeHistoryUseCases({
    index: historyIndex,
    semantic:
      config.searchHelperScript === null
        ? null
        : new EmbedHelper({
            script: config.searchHelperScript,
            wrapper: searchHelperScope(config.searchHelperMemoryMax),
            log: (message) => {
              logger.warn(message);
            },
          }),
    projects: new GitProjectFolder(),
    accounts,
    accountUuids: new ClaudeAccountUuids(),
    homeDir: config.homeDir,
    roots: config.historyRoots,
  });
  const useCases = makeUseCases({
    repos: createRepositories(db, logger),
    tx: new KyselyTransactionRunner(db, logger),
    clock: systemClock,
    events: hub,
    fs,
    accounts,
    chatSearch: new CommandChatSearch(config.chatSearchCmd),
    quota: new ClaudeQuotaFiles(config.quotaDir, { refreshCommand: config.quotaRefreshCmd }),
    textSearch: new RipgrepTextSearch(config.rgBin),
    github: new CachedGithub(new GhCliGithub(config.ghBin)),
    transcripts: host,
    git: new GitCli(),
  });
  const app = createApp({
    useCases,
    history,
    hub,
    chatActivity: new ChatActivityFeed(hub, loadChatActivitySnapshot(useCases), logger),
    host,
    meta: { homeDir: fs.homeDir, version: packageJson.version },
    auth: {
      mode: config.authMode,
      authFile: new AuthFile(config.authFile),
      tokenFile: new MachineTokenFile(config.machineTokenFile),
    },
    machines: new MachinesFile(config.machinesFile, config.homeDir, logger),
    logger,
    staticDir: config.staticDir,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info({ host: config.host, port: config.port, db: config.databasePath }, 'listening');
  });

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
