import { join } from 'node:path';
import {
  ClaudeAccountDirectory,
  CachedGithub,
  createDatabase,
  createRepositories,
  GhCliGithub,
  GitCli,
  KyselyTransactionRunner,
  NodeFileSystem,
  NO_TEXT_SEARCH,
  systemClock,
} from '@modelboard/core';
import { AgentId } from '@modelboard/shared';
import { loadConfig } from '../config.ts';
import { createLogger } from '../logger.ts';
import { ClaudeAgentSdkRuntime } from '../runtime/claude-agent-sdk-runtime.ts';
import { startWorker } from './worker.ts';

/** Below the unit's TimeoutStopSec, so a stuck shutdown still exits on its own. */
const SHUTDOWN_TIMEOUT_MS = 25_000;

/** Connections of one worker's PostgreSQL pool: every running agent has a worker. */
const WORKER_POOL_SIZE = 2;

const agentArg = (argv: readonly string[]): AgentId => {
  const index = argv.indexOf('--agent');
  const parsed = AgentId.safeParse(index >= 0 ? argv[index + 1] : undefined);
  if (!parsed.success) throw new Error('Usage: worker.js --agent <agent id>');
  return parsed.data;
};

/** One agent's worker process, started by the agent host (design §11). */
const main = async (): Promise<void> => {
  const agentId = agentArg(process.argv.slice(2));
  const config = loadConfig();
  const logger = createLogger(config).child({ agentId });
  // The host runs the migrations before it starts any worker.
  const database = createDatabase(
    config.database.dialect === 'postgres'
      ? { ...config.database, poolSize: WORKER_POOL_SIZE }
      : config.database,
    {
      onPoolError: (err) => {
        logger.error({ err }, 'database connection error');
      },
    },
  );
  const { db } = database;
  const worker = await startWorker({
    agentId,
    socketPath: join(config.agentSocketsDir, `${agentId}.sock`),
    release: config.releaseDir,
    repos: createRepositories(db, logger),
    tx: new KyselyTransactionRunner(database, logger),
    io: {
      fs: new NodeFileSystem(config.homeDir),
      github: new CachedGithub(new GhCliGithub(config.ghBin)),
      git: new GitCli(),
      textSearch: NO_TEXT_SEARCH,
    },
    runtime: new ClaudeAgentSdkRuntime({
      claudeBin: config.claudeBin,
      homeDir: config.homeDir,
      logger,
    }),
    accounts: new ClaudeAccountDirectory(config.claudeAccountCmd),
    clock: systemClock,
    logger,
    idleTimeoutMs: config.idleTimeoutMs,
    defaultConfigDir: config.defaultClaudeConfigDir,
    runnerModeFile: config.runnerModeFile,
  });

  const stop = (signal: string): void => {
    logger.info({ signal }, 'stopping');
    setTimeout(() => {
      logger.error('shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    void worker.shutdown('Interrupted: the agent was stopped.');
  };
  process.on('SIGINT', () => {
    stop('SIGINT');
  });
  process.on('SIGTERM', () => {
    stop('SIGTERM');
  });

  await worker.exited;
  await db.destroy();
  process.exit(0);
};

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
