import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDatabase,
  createRepositories,
  KyselyTransactionRunner,
  NO_GIT,
  NO_GITHUB,
  NO_TEXT_SEARCH,
  NodeFileSystem,
  parseSnapshot,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import type { RunnerExportPreview } from '@modelboard/shared';
import { newProjectId } from '@modelboard/shared';
import express from 'express';
import { pino } from 'pino';
import { afterEach, expect, it } from 'vitest';
import { errorHandler } from '../src/http/errors.ts';
import { runnerRouter } from '../src/http/runner.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it('exports every row with the outbox seq, and previews the counts and remotes of the projects', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mb-export-'));
  dirs.push(home);
  const path = join(home, 'proj');
  mkdirSync(join(path, '.git'), { recursive: true });
  writeFileSync(
    join(path, '.git', 'config'),
    '[remote "origin"]\n\turl = git@github.com:o/p.git\n',
  );
  const database = createDatabase({ dialect: 'sqlite', path: ':memory:' });
  await runMigrations(database);
  const repos = createRepositories(database.db);
  const id = newProjectId();
  const at = new Date().toISOString() as never;
  await repos.projects.insert({
    id,
    path,
    key: 'PR',
    numberingProjectId: null,
    taskKey: 'PR',
    color: 'blue',
    remotes: [],
    machineId: null,
    open: true,
    tabIndex: 0,
    deletedAt: null,
    createdAt: at,
    lastOpenedAt: at,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/runner',
    runnerRouter(
      repos.outbox,
      { has: () => true } as never,
      '/none',
      {
        tx: new KyselyTransactionRunner(database),
        clock: systemClock,
        projects: repos.projects,
        io: {
          fs: new NodeFileSystem(home),
          git: NO_GIT,
          github: NO_GITHUB,
          textSearch: NO_TEXT_SEARCH,
        },
      },
      {} as never,
    ),
  );
  app.use(errorHandler(pino({ level: 'silent' })));
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${String((server.address() as { port: number }).port)}/api/runner`;
    const preview = (await (await fetch(`${base}/export/preview`)).json()) as RunnerExportPreview;
    expect(preview.counts['projects']).toBe(1);
    expect(preview.projects).toEqual([{ id, key: 'PR', path, remotes: ['github.com/o/p'] }]);

    const response = await fetch(`${base}/export`);
    expect(response.headers.get('content-type')).toBe('application/x-ndjson');
    const snapshot = parseSnapshot((await response.text()).split('\n'));
    expect(snapshot.header.counts['projects']).toBe(1);
    expect(snapshot.rows.projects[0]).toMatchObject({ id, remotes: '["github.com/o/p"]' });
  } finally {
    server.close();
    await database.db.destroy();
  }
});
