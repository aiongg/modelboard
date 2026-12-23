import type { Kysely } from 'kysely';
import type { Repositories, TransactionRunner } from '../domain/ports.ts';
import { isTransactionConflict, sqliteWriteTransaction } from './db/database.ts';
import type { AppDatabase, SqliteWriteOptions } from './db/database.ts';
import type { Database } from './db/schema.ts';
import { KyselyAgentMarkRepository } from './repositories/kysely-agent-mark-repository.ts';
import { KyselyAgentRepository } from './repositories/kysely-agent-repository.ts';
import { KyselyAgentSessionRepository } from './repositories/kysely-agent-session-repository.ts';
import {
  KyselyBoardItemRepository,
  type RepositoryLogger,
} from './repositories/kysely-board-item-repository.ts';
import { KyselyAskRepository } from './repositories/kysely-ask-repository.ts';
import { KyselyBoardRepository } from './repositories/kysely-board-repository.ts';
import { KyselyProjectFolderRepository } from './repositories/kysely-project-folder-repository.ts';
import { KyselyBoardSlotRepository } from './repositories/kysely-board-slot-repository.ts';
import { KyselyPushRepository } from './repositories/kysely-push-repository.ts';
import { KyselyTaskCatchupRepository } from './repositories/kysely-task-catchup-repository.ts';
import { KyselyHandoffGuardRepository } from './repositories/kysely-handoff-guard-repository.ts';
import { KyselyGithubSummaryRepository } from './repositories/kysely-github-summary-repository.ts';
import { KyselyLegacyEntryRepository } from './repositories/kysely-legacy-entry-repository.ts';
import { KyselySettingsRepository } from './repositories/kysely-settings-repository.ts';
import { KyselyMachineOutboxRepository } from './repositories/kysely-machine-outbox-repository.ts';
import { KyselyOutboxRepository } from './repositories/kysely-outbox-repository.ts';
import { KyselyProjectRepository } from './repositories/kysely-project-repository.ts';
import { KyselyMcpServerRepository } from './repositories/kysely-mcp-server-repository.ts';
import { KyselyMcpServerStatusRepository } from './repositories/kysely-mcp-server-status-repository.ts';
import { KyselySecretRepository } from './repositories/kysely-secret-repository.ts';
import { KyselySearchRepository } from './repositories/kysely-search-repository.ts';
import { KyselySnapshotRepository } from './repositories/kysely-snapshot-repository.ts';
import { KyselyTaskDependencyRepository } from './repositories/kysely-task-dependency-repository.ts';
import { KyselyTaskEventRepository } from './repositories/kysely-task-event-repository.ts';
import { KyselyTaskRepository } from './repositories/kysely-task-repository.ts';

/** `logger` hears about rows this release cannot read, which listings leave out. */
export const createRepositories = (
  db: Kysely<Database>,
  logger?: RepositoryLogger,
): Repositories => {
  const search = new KyselySearchRepository(db);
  return {
    projects: new KyselyProjectRepository(db),
    boards: new KyselyBoardRepository(db),
    items: new KyselyBoardItemRepository(db, logger, search),
    agents: new KyselyAgentRepository(db, search),
    marks: new KyselyAgentMarkRepository(db, logger),
    sessions: new KyselyAgentSessionRepository(db, logger),
    legacyEntries: new KyselyLegacyEntryRepository(db),
    settings: new KyselySettingsRepository(db),
    githubSummaries: new KyselyGithubSummaryRepository(db),
    push: new KyselyPushRepository(db),
    secrets: new KyselySecretRepository(db),
    mcpServers: new KyselyMcpServerRepository(db),
    mcpServerStatus: new KyselyMcpServerStatusRepository(db),
    tasks: new KyselyTaskRepository(db, logger, search),
    taskDependencies: new KyselyTaskDependencyRepository(db),
    asks: new KyselyAskRepository(db, logger),
    taskEvents: new KyselyTaskEventRepository(db),
    taskCatchups: new KyselyTaskCatchupRepository(db, search),
    boardSlots: new KyselyBoardSlotRepository(db),
    projectFolders: new KyselyProjectFolderRepository(db),
    search,
    outbox: new KyselyOutboxRepository(db),
    machineOutbox: new KyselyMachineOutboxRepository(db),
    snapshot: new KyselySnapshotRepository(db, search),
    handoffGuards: new KyselyHandoffGuardRepository(db),
  };
};

/** Attempts of a PostgreSQL transaction that keeps conflicting with concurrent ones. */
const MAX_ATTEMPTS = 10;
/** Upper bound of the random wait before the next attempt, by attempt, in ms. */
const backoffMs = (attempt: number): number => Math.random() * Math.min(200, 4 * 2 ** attempt);

/**
 * On PostgreSQL, transactions run SERIALIZABLE and run again when they conflict with a concurrent
 * one, so `work` may run more than once: it must do nothing but database and clock work, and
 * keep no state outside its result. On SQLite each transaction takes the write lock as it begins
 * and waits for it (`sqliteWriteTransaction`), so they run one at a time across processes.
 */
export class KyselyTransactionRunner implements TransactionRunner {
  constructor(
    private readonly database: AppDatabase,
    private readonly logger?: RepositoryLogger,
    private readonly sqlite: Pick<SqliteWriteOptions, 'busyWaitMs'> = {},
  ) {}

  async run<T>(work: (repos: Repositories) => Promise<T>): Promise<T> {
    const { db, dialect } = this.database;
    const inTransaction = (trx: Kysely<Database>) => work(createRepositories(trx, this.logger));
    if (dialect === 'sqlite') {
      return sqliteWriteTransaction(db, inTransaction, { ...this.sqlite, logger: this.logger });
    }
    for (let attempt = 1; ; attempt++) {
      try {
        return await db.transaction().setIsolationLevel('serializable').execute(inTransaction);
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS || !isTransactionConflict(err)) throw err;
        await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt)));
      }
    }
  }
}
