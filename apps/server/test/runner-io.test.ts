import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_GIT, NO_GITHUB, NO_TEXT_SEARCH, NodeFileSystem } from '@modelboard/core';
import type { Project } from '@modelboard/shared';
import express from 'express';
import { afterEach, expect, it } from 'vitest';
import { runnerRouter } from '../src/http/runner.ts';
import { errorHandler } from '../src/http/errors.ts';
import { pino } from 'pino';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const start = async () => {
  const home = mkdtempSync(join(tmpdir(), 'mb-io-'));
  dirs.push(home);
  const project = join(home, 'proj');
  mkdirSync(project);
  mkdirSync(join(home, 'other'));
  writeFileSync(join(project, 'a.txt'), 'hello');
  const io = {
    fs: new NodeFileSystem(home),
    git: NO_GIT,
    github: NO_GITHUB,
    textSearch: NO_TEXT_SEARCH,
  };
  const app = express();
  app.use(express.json());
  app.use(
    '/api/runner',
    runnerRouter(
      {} as never,
      { has: () => true } as never,
      '/none',
      {
        tx: {} as never,
        clock: {} as never,
        projects: { list: () => Promise.resolve([{ path: project } as Project]) } as never,
        io,
      },
      {} as never,
    ),
  );
  app.use(errorHandler(pino({ level: 'silent' })));
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const call = async (path: string, args: unknown[]) => {
    const res = await fetch(`http://127.0.0.1:${String(port)}/api/runner/io/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ args }),
    });
    return { status: res.status, body: (await res.json()) as { result?: unknown } };
  };
  return { home, project, call, close: () => server.close() };
};

it('serves a project folder and refuses paths outside the project folders and the home', async () => {
  const s = await start();
  try {
    const ok = await s.call('fs/statInside', [s.project, 'a.txt']);
    expect(ok.status).toBe(200);
    // Bytes cross the link as base64.
    const head = await s.call('fs/readHead', [join(s.project, 'a.txt'), 10]);
    expect(head.body.result).toEqual({ $bytes: Buffer.from('hello').toString('base64') });

    // Another folder of the home is not a project folder.
    expect((await s.call('fs/listInside', [join(s.home, 'other'), ''])).status).toBe(403);
    expect((await s.call('fs/statInside', [s.project, '../other'])).status).toBe(403);
    expect((await s.call('git/branches', ['/etc'])).status).toBe(403);
    // The folder picker may look anywhere in the home, and not outside it.
    expect((await s.call('fs/listDirs', [join(s.home, 'other')])).status).toBe(200);
    expect((await s.call('fs/listDirs', ['/etc'])).status).toBe(403);
    expect((await s.call('fs/rm', [s.home])).status).toBe(404);
    expect((await s.call('fs/realDir', ['relative'])).status).toBe(400);
  } finally {
    s.close();
  }
});
