import type { Kysely } from 'kysely';
import type { Repositories, TransactionRunner } from '../domain/ports.ts';
import type { Database } from './db/schema.ts';
import { KyselyBoardRepository } from './repositories/kysely-board-repository.ts';
import { KyselyNoteRepository } from './repositories/kysely-note-repository.ts';

export class KyselyTransactionRunner implements TransactionRunner {
  constructor(private readonly db: Kysely<Database>) {}

  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T> {
    return this.db
      .transaction()
      .execute((trx) =>
        work({ boards: new KyselyBoardRepository(trx), notes: new KyselyNoteRepository(trx) }),
      );
  }
}
