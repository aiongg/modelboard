import { unlinkSync } from 'node:fs';
import {
  ClaudeAccountDirectory,
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import type { AgentId } from '@modelboard/shared';
import { loadConfig } from './config.ts';
import { HostEventBus } from './link/event-bus.ts';
import { createLinkServer, listenOnSocket } from './link/server.ts';
import { createLogger } from './logger.ts';
import type { HostTool } from './runtime/agent-runtime.ts';
import { ClaudeAgentSdkRuntime } from './runtime/claude-agent-sdk-runtime.ts';
import { AgentRecords } from './sessions/agent-records.ts';
import { ModelCatalog } from './sessions/model-catalog.ts';
import { PermissionBroker } from './sessions/permission-broker.ts';
import { SessionManager } from './sessions/session-manager.ts';
import { TurnSlots } from './sessions/turn-slots.ts';
import { MODELBOARD_PROMPT_NOTE, openAgentsTool } from './tools/open-agents.ts';

/** Below the unit's TimeoutStopSec, so a stuck shutdown still exits on its own. */
const SHUTDOWN_TIMEOUT_MS = 25_000;

const main = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger(config);

  const db = createDatabase(config.databasePath);
  await runMigrations(db);

  const repos = createRepositories(db);
  const bus = new HostEventBus();
  const accounts = new ClaudeAccountDirectory(config.claudeAccountCmd);
  const useCases = makeUseCases({
    repos,
    tx: new KyselyTransactionRunner(db),
    clock: systemClock,
    events: bus,
    fs: new NodeFileSystem(config.homeDir),
    accounts,
  });
  const runtime = new ClaudeAgentSdkRuntime({
    claudeBin: config.claudeBin,
    homeDir: config.homeDir,
    logger,
  });
  const records = new AgentRecords(repos, bus, systemClock);
  const manager: SessionManager = new SessionManager({
    runtime,
    records,
    broker: new PermissionBroker(records, logger),
    repos,
    accounts,
    slots: new TurnSlots(config.maxRunningAgents),
    clock: systemClock,
    logger,
    idleTimeoutMs: config.idleTimeoutMs,
    defaultConfigDir: config.defaultClaudeConfigDir,
    systemPromptAppend: MODELBOARD_PROMPT_NOTE,
    toolsFor: (agentId: AgentId): HostTool[] => [
      openAgentsTool(
        {
          spawnAgents: useCases.spawnAgents,
          sendMessage: (id, input) => manager.sendMessage(id, input),
        },
        agentId,
      ),
    ],
  });
  const models = new ModelCatalog(() => runtime.listModels(), logger);

  const recovered = await manager.recover();
  if (recovered > 0) logger.info({ recovered }, 'reset agents interrupted by the last stop');

  const link = createLinkServer({
    commands: {
      sendMessage: (id, input) => manager.sendMessage(id, input),
      interrupt: (id) => manager.interrupt(id),
      decidePermission: (id, requestId, decision, message) =>
        manager.decidePermission(id, requestId, decision, message),
      reloadConfig: (id) => manager.reloadConfig(id),
      stop: (id) => manager.stop(id),
    },
    models: () => models.list(),
    bus,
    logger,
  });
  await listenOnSocket(link.server, config.socketPath);
  logger.info(
    { socket: config.socketPath, db: config.databasePath, claude: config.claudeBin },
    'agent host listening',
  );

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
    const closed = new Promise<void>((resolve) => {
      link.server.close(() => {
        resolve();
      });
    });
    link.endStreams();
    link.server.closeIdleConnections();
    void manager
      .shutdown()
      .then(() => closed)
      .then(() => db.destroy())
      .then(
        () => 0,
        (err: unknown) => {
          logger.error({ err }, 'shutdown failed');
          return 1;
        },
      )
      .then((code) => {
        try {
          unlinkSync(config.socketPath);
        } catch {
          // The server removed it on close.
        }
        process.exit(code);
      });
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
