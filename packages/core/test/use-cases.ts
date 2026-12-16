import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRepositories,
  KyselyTransactionRunner,
  makeBoardOperations,
  localIoDeps,
  makeUseCases,
  NO_GIT,
  NO_GITHUB,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_TRANSCRIPTS,
  NodeFileSystem,
  systemClock,
} from '../src/index.ts';
import type { AppDatabase, CoreDeps } from '../src/index.ts';

export interface TestUseCases {
  deps: CoreDeps;
  useCases: ReturnType<typeof makeUseCases>;
  /** Board operations without the quiet wait before a write. */
  boardOps: ReturnType<typeof makeBoardOperations>;
  /** A home folder holding `proj/`; removed by `cleanup`. */
  home: string;
  cleanup(): void;
}

/** The use cases on `database`, with no transcripts, search or GitHub. */
export const testUseCases = (database: AppDatabase): TestUseCases => {
  const home = mkdtempSync(join(tmpdir(), 'modelboard-core-'));
  mkdirSync(join(home, 'proj'));
  const deps: CoreDeps = {
    repos: createRepositories(database.db),
    tx: new KyselyTransactionRunner(database),
    clock: systemClock,
    events: { publish: () => undefined },
    boardEvents: { publishBoard: () => undefined },
    ...localIoDeps(createRepositories(database.db), {
      fs: new NodeFileSystem(home),
      git: NO_GIT,
      github: NO_GITHUB,
      textSearch: NO_TEXT_SEARCH,
    }),
    accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve('/x') },
    quota: NO_QUOTA,
    transcripts: NO_TRANSCRIPTS,
  };
  return {
    deps,
    useCases: makeUseCases(deps),
    boardOps: makeBoardOperations(deps, { quietMs: 0 }),
    home,
    cleanup: () => {
      rmSync(home, { recursive: true, force: true });
    },
  };
};
