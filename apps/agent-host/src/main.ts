import { unlinkSync } from 'node:fs';
import {
  ClaudeAccountDirectory,
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NO_CHAT_SEARCH,
  NodeFileSystem,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import type { Config } from './config.ts';
import { loadConfig } from './config.ts';
import { HostEventBus } from './link/event-bus.ts';
import { createLinkServer, listenOnSocket } from './link/server.ts';
import { createLogger } from './logger.ts';
import { ClaudeAgentSdkRuntime } from './runtime/claude-agent-sdk-runtime.ts';
import { AgentRecords } from './sessions/agent-records.ts';
import { pruneLegacyEntries } from './sessions/legacy-entries.ts';
import { ModelCatalog } from './sessions/model-catalog.ts';
import { AgentSessionFiles } from './sessions/session-files.ts';
import { TranscriptService } from './sessions/transcript-service.ts';
import { accountConfigDirs } from './sessions/transcripts.ts';
import { InProcessWorkerLauncher, SystemdWorkerLauncher } from './supervisor/launcher.ts';
import { ProcMeminfoProbe, SlotScheduler } from './supervisor/slot-scheduler.ts';
import { WorkerSupervisor } from './supervisor/supervisor.ts';
import { startWorker } from './worker/worker.ts';

/** Below the unit's TimeoutStopSec, so a stuck shutdown still exits on its own. */
const SHUTDOWN_TIMEOUT_MS = 25_000;

/**
 * What a worker unit needs that its login shell does not give it, as this host resolved it.
 * CLAUDE_CONFIG_DIR passes on only when set: Claude Code reads `~/.claude.json` only without it.
 */
const workerEnv = (config: Config): Record<string, string> => ({
  ...(process.env['CLAUDE_CONFIG_DIR'] && { CLAUDE_CONFIG_DIR: config.defaultClaudeConfigDir }),
  NODE_ENV: config.nodeEnv,
  LOG_LEVEL: config.logLevel,
  DATABASE_PATH: config.databasePath,
  CLAUDE_BIN: config.claudeBin,
  CLAUDE_ACCOUNT_CMD: config.claudeAccountCmd,
  AGENT_IDLE_TIMEOUT: String(config.idleTimeoutMs / 1000),
  AGENT_SOCKETS_DIR: config.agentSocketsDir,
});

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
    chatSearch: NO_CHAT_SEARCH,
  });
  const runtime = new ClaudeAgentSdkRuntime({
    claudeBin: config.claudeBin,
    homeDir: config.homeDir,
    logger,
  });
  const inProcess =
    config.workerMode === 'inprocess'
      ? new InProcessWorkerLauncher((agentId, socketPath) =>
          startWorker({
            agentId,
            socketPath,
            release: config.releaseDir,
            repos,
            runtime,
            accounts,
            clock: systemClock,
            logger: logger.child({ agentId }),
            idleTimeoutMs: config.idleTimeoutMs,
            defaultConfigDir: config.defaultClaudeConfigDir,
          }),
        )
      : null;
  const configDirs = (): Promise<string[]> =>
    accountConfigDirs(accounts, config.defaultClaudeConfigDir, logger);
  const supervisor = new WorkerSupervisor({
    launcher:
      inProcess ??
      new SystemdWorkerLauncher({
        releaseDir: config.workerReleaseDir,
        memoryMax: config.workerMemoryMax,
        env: workerEnv(config),
        logger,
      }),
    socketsDir: config.agentSocketsDir,
    repos,
    records: new AgentRecords(
      repos,
      bus,
      systemClock,
      new AgentSessionFiles(repos, systemClock, configDirs, logger),
    ),
    bus,
    spawnAgents: useCases.spawnAgents,
    board: useCases.board,
    scheduler: new SlotScheduler({
      maxRunning: config.maxRunningAgents,
      minFreeBytes: config.minFreeMemoryBytes,
      probe: new ProcMeminfoProbe(),
      logger,
    }),
    logger,
  });
  const models = new ModelCatalog(() => runtime.listModels(), logger);

  const { adopted, recovered } = await supervisor.start();
  if (adopted > 0) logger.info({ adopted }, 'adopted running agent workers');
  if (recovered > 0) logger.info({ recovered }, 'reset agents interrupted by the last stop');

  const transcripts = new TranscriptService({
    repos,
    configDirs,
    liveTail: (agentId) => supervisor.liveTail(agentId),
    logger,
  });

  const link = createLinkServer({
    commands: supervisor,
    models: () => models.list(),
    entries: (agentId, after) => transcripts.listEntries(agentId, after),
    bus,
    logger,
  });
  await listenOnSocket(link.server, config.socketPath);
  logger.info(
    {
      socket: config.socketPath,
      workers: config.agentSocketsDir,
      workerMode: config.workerMode,
      db: config.databasePath,
      claude: config.claudeBin,
    },
    'agent host listening',
  );

  // Reads merge archived rows correctly while this runs, so it need not hold up the link.
  void pruneLegacyEntries({ repos, transcripts, logger }).then(
    (pruned) => {
      if (pruned.agents > 0) logger.info(pruned, 'pruned archived transcript rows');
    },
    (err: unknown) => {
      logger.error({ err }, 'pruning archived transcript rows failed');
    },
  );

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down; agent workers keep running');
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
    supervisor.close();
    void (inProcess?.shutdown('Interrupted: agent host stopped.') ?? Promise.resolve())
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
