import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DiffFile } from '@modelboard/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffFile } from '../src/application/diff.ts';
import { kindHandler } from '../src/application/board-kinds.ts';
import type { GitSource } from '../src/domain/ports.ts';
import { NO_GITHUB } from '../src/infrastructure/cached-github.ts';
import { GitCli, NO_GIT } from '../src/infrastructure/git-cli.ts';
import { NodeFileSystem } from '../src/infrastructure/node-file-system.ts';

let dir: string;
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
const write = (path: string, text: string): void => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const cli = new GitCli();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-diff-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  write('keep.txt', 'one\ntwo\nthree\n');
  write('gone.txt', 'bye\n');
  write('old-name.txt', 'a long enough body\nto be seen as a rename\nwhen it moves\n');
  write('.gitignore', 'ignored.log\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  git('switch', '-q', '-c', 'feature');
  write('feature.txt', 'new\n');
  git('add', '.');
  git('commit', '-q', '-m', 'feature');
  git('switch', '-q', 'main');
  write('main-only.txt', 'm\n');
  git('add', '.');
  git('commit', '-q', '-m', 'main moves on');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('GitCli', () => {
  it('lists the working tree: edits, deletes, renames and untracked files, not ignored ones', async () => {
    write('keep.txt', 'one\nTWO\nthree\nfour\n');
    rmSync(join(dir, 'gone.txt'));
    renameSync(join(dir, 'old-name.txt'), join(dir, 'new-name.txt'));
    git('add', 'new-name.txt');
    write('fresh/untracked.txt', 'x\ny\n');
    write('ignored.log', 'noise\n');
    const result = await cli.files(dir, { base: null, head: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byPath = new Map(result.value.files.map((f) => [f.path, f]));
    expect(byPath.get('keep.txt')).toMatchObject({ status: 'M', additions: 2, deletions: 1 });
    expect(byPath.get('gone.txt')).toMatchObject({ status: 'D', deletions: 1 });
    expect(byPath.get('new-name.txt')).toMatchObject({ status: 'R', oldPath: 'old-name.txt' });
    expect(byPath.get('fresh/untracked.txt')).toMatchObject({ status: 'A', additions: 2 });
    expect(byPath.has('ignored.log')).toBe(false);
    expect(result.value.openable).toBe(true);
  });

  it('compares a branch with the default branch from the merge base', async () => {
    const result = await cli.files(dir, { base: null, head: 'feature' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.base).toBe('main');
    expect(result.value.files.map((f) => f.path)).toEqual(['feature.txt']);
    expect(result.value.openable).toBe(false);
    const branches = await cli.branches(dir);
    expect(branches.ok && branches.value.map((b) => b.name).sort()).toEqual(['feature', 'main']);
    expect(branches.ok && branches.value.find((b) => b.current)?.name).toBe('main');
  });

  it('rejects refs that read as options or do not exist', async () => {
    for (const head of [
      '--output=/tmp/mb-diff-pwned',
      '-p',
      'nope',
      'main; echo',
      'feature^{tree}x',
    ]) {
      const result = await cli.files(dir, { base: null, head });
      expect(result).toMatchObject({ ok: false, reason: 'bad_ref' });
    }
    expect(await cli.files(dir, { base: '--stat', head: 'feature' })).toMatchObject({
      ok: false,
      reason: 'bad_ref',
    });
  });

  it('says so for a folder that is not a repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'mb-nogit-'));
    try {
      expect(await cli.files(plain, { base: null, head: null })).toMatchObject({
        ok: false,
        reason: 'not_git',
      });
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('gives both sides of a file, reading the working tree from disk', async () => {
    const fs = new NodeFileSystem(dir);
    const result = await diffFile(cli, fs, dir, { base: null, head: null }, 'keep.txt');
    expect(result).toMatchObject({
      ok: true,
      original: { text: 'one\ntwo\nthree\n' },
      modified: { text: 'one\nTWO\nthree\nfour\n' },
      language: null,
    });
    const added = await diffFile(cli, fs, dir, { base: 'main', head: 'feature' }, 'feature.txt');
    expect(added).toMatchObject({
      ok: true,
      original: { text: null },
      modified: { text: 'new\n' },
    });
  });
});

describe('diff attachment text', () => {
  const file = (over: Partial<DiffFile>): DiffFile => ({
    path: 'a.ts',
    oldPath: null,
    status: 'M',
    additions: 3,
    deletions: 1,
    binary: false,
    ...over,
  });
  const fake: GitSource = {
    ...NO_GIT,
    files: () =>
      Promise.resolve({
        ok: true,
        value: {
          base: 'main',
          head: 'feature',
          openable: false,
          files: [
            file({}),
            file({ path: 'b.png', status: 'A', additions: null, deletions: null, binary: true }),
          ],
          truncated: false,
        },
      }),
    patch: (_cwd, _range, f) =>
      Promise.resolve({ ok: true, value: f.path === 'a.ts' ? '@@ -1 +1 @@\n-a\n+b\n' : null }),
  };
  const ctx = (git: GitSource) =>
    ({ repos: {}, fs: {}, github: NO_GITHUB, git, workspacePath: '/w' }) as never;
  const item = (path: string | null) =>
    ({ id: 'i', kind: 'diff', data: { base: null, head: 'feature', path } }) as never;

  it('lists the files with counts, or gives one file as a unified diff', async () => {
    const handler = kindHandler('diff');
    expect(await handler.attachmentText(item(null), ctx(fake))).toBe(
      'main...feature: 2 changed files\nM a.ts (+3 -1)\nA b.png (binary)',
    );
    expect(await handler.attachmentText(item('a.ts'), ctx(fake))).toBe(
      'main...feature: M a.ts (+3 -1)\n\n@@ -1 +1 @@\n-a\n+b\n',
    );
    expect(handler.title(item('a.ts'), { agents: new Map() })).toBe('Diff default...feature a.ts');
  });

  it('reports git failures as text', async () => {
    const text = await kindHandler('diff').attachmentText(item(null), ctx(NO_GIT));
    expect(text).toContain('git is not available here');
  });
});
