import type { Kysely } from 'kysely';
import type { Repositories, TransactionRunner } from '../domain/ports.ts';
import type { Database } from './db/schema.ts';
import { KyselyAgentEntryRepository } from './repositories/kysely-agent-entry-repository.ts';
import { KyselyAgentMarkRepository } from './repositories/kysely-agent-mark-repository.ts';
import { KyselyAgentRepository } from './repositories/kysely-agent-repository.ts';
import { KyselyAgentSessionRepository } from './repositories/kysely-agent-session-repository.ts';
import {
  KyselyBoardItemRepository,
  type RepositoryLogger,
} from './repositories/kysely-board-item-repository.ts';
import { KyselyBoardRepository } from './repositories/kysely-board-repository.ts';
import { KyselyLegacyEntryRepository } from './repositories/kysely-legacy-entry-repository.ts';
import { KyselySettingsRepository } from './repositories/kysely-settings-repository.ts';
import { KyselyWorkspaceRepository } from './repositories/kysely-workspace-repository.ts';

/** `logger` hears about rows this release cannot read, which listings leave out. */
export const createRepositories = (
  db: Kysely<Database>,
  logger?: RepositoryLogger,
): Repositories => ({
  workspaces: new KyselyWorkspaceRepository(db),
  boards: new KyselyBoardRepository(db),
  items: new KyselyBoardItemRepository(db, logger),
  agents: new KyselyAgentRepository(db),
  entries: new KyselyAgentEntryRepository(db),
  marks: new KyselyAgentMarkRepository(db),
  sessions: new KyselyAgentSessionRepository(db),
  legacyEntries: new KyselyLegacyEntryRepository(db),
  settings: new KyselySettingsRepository(db),
});

export class KyselyTransactionRunner implements TransactionRunner {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger?: RepositoryLogger,
  ) {}

  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T> {
    return this.db.transaction().execute((trx) => work(createRepositories(trx, this.logger)));
  }
}
