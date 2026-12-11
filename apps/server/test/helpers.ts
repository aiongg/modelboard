import type { Express } from 'express';
import { pino } from 'pino';
import { makeBoardUseCases } from '../src/application/boards.ts';
import { makeNoteUseCases } from '../src/application/notes.ts';
import { createApp } from '../src/http/app.ts';
import { systemClock } from '../src/infrastructure/clock.ts';
import { createDatabase } from '../src/infrastructure/db/database.ts';
import { runMigrations } from '../src/infrastructure/db/migrate.ts';
import { KyselyBoardRepository } from '../src/infrastructure/repositories/kysely-board-repository.ts';
import { KyselyNoteRepository } from '../src/infrastructure/repositories/kysely-note-repository.ts';
import { KyselyTransactionRunner } from '../src/infrastructure/transaction.ts';

export const buildTestApp = async (): Promise<{ app: Express; close: () => Promise<void> }> => {
  const db = createDatabase(':memory:');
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
    logger: pino({ level: 'silent' }),
  });
  return { app, close: () => db.destroy() };
};
