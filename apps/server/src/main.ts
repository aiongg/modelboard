import {
  ClaudeAccountDirectory,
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
import { UnixSocketAgentHostClient } from './agent-host/unix-socket-client.ts';
import { loadConfig } from './config.ts';
import { createApp } from './http/app.ts';
import { ChatActivityFeed } from './http/chat-activity-feed.ts';
import { RealtimeHub } from './http/realtime-hub.ts';
import { createLogger } from './logger.ts';
import { HubLink, LinkedRequests } from './machines/hub-link.ts';
import { MachineLinks } from './machines/machine-links.ts';
import { PairingCodes } from './machines/pairing-codes.ts';
import { MachineRegistry } from './machines/registry.ts';
import { releaseId } from './release.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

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
  const useCases = makeUseCases({
    repos: createRepositories(db, logger),
    tx: new KyselyTransactionRunner(db, logger),
    clock: systemClock,
    events: hub,
    fs,
    accounts: new ClaudeAccountDirectory(config.claudeAccountCmd),
    chatSearch: new CommandChatSearch(config.chatSearchCmd),
    textSearch: new RipgrepTextSearch(config.rgBin),
    github: new CachedGithub(new GhCliGithub(config.ghBin)),
    transcripts: host,
    git: new GitCli(),
  });
  const release = releaseId();
  const linked = new LinkedRequests();
  const machines = new MachineLinks({
    registry: new MachineRegistry(config.pairedMachinesFile, logger),
    release,
    logger,
  });
  const hubLink = new HubLink({ path: config.hubLinkFile, release, linked, logger });
  const app = createApp({
    useCases,
    hub,
    chatActivity: new ChatActivityFeed(hub, useCases.agents.listChatActivity, logger),
    host,
    meta: { homeDir: fs.homeDir, version: packageJson.version },
    auth: {
      mode: config.authMode,
      authFile: new AuthFile(config.authFile),
      linked,
    },
    machines,
    pairingCodes: new PairingCodes(),
    hubLink,
    logger,
    staticDir: config.staticDir,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info({ host: config.host, port: config.port, db: config.databasePath }, 'listening');
  });
  server.on('upgrade', machines.handleUpgrade);
  await hubLink.start(app);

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
    hubLink.close();
    machines.close();
    server.close((err) => {
      Promise.all([host.close(), db.destroy()])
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
