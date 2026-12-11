import { loadConfig } from './config.ts';
import { makeBoardUseCases } from './application/boards.ts';
import { makeNoteUseCases } from './application/notes.ts';
import { createApp } from './http/app.ts';
import { systemClock } from './infrastructure/clock.ts';
import { createDatabase } from './infrastructure/db/database.ts';
import { runMigrations } from './infrastructure/db/migrate.ts';
import { KyselyBoardRepository } from './infrastructure/repositories/kysely-board-repository.ts';
import { KyselyNoteRepository } from './infrastructure/repositories/kysely-note-repository.ts';
import { KyselyTransactionRunner } from './infrastructure/transaction.ts';
import { createLogger } from './logger.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const main = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger(config);

  const db = createDatabase(config.databasePath);
  await runMigrations(db);

  const boards = new KyselyBoardRepository(db);
  const notes = new KyselyNoteRepository(db);
  const tx = new KyselyTransactionRunner(db);
  const clock = systemClock;
  const app = createApp({
    useCases: {
      boards: makeBoardUseCases({ tx, boards, notes, clock }),
      notes: makeNoteUseCases({ tx, notes, clock }),
    },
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
    server.close((err) => {
      db.destroy()
        .catch((destroyErr: unknown) => {
          logger.error({ err: destroyErr }, 'closing database failed');
        })
        .finally(() => {
          process.exit(err ? 1 : 0);
        });
    });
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
