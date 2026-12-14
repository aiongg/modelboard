import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeGithubUseCases } from '../src/application/github.ts';
import { parseUnifiedDiff, patchSides, remoteIsRepo } from '../src/application/github-diff.ts';
import { GitCli } from '../src/infrastructure/git-cli.ts';
import { NodeFileSystem } from '../src/infrastructure/node-file-system.ts';

describe('remoteIsRepo', () => {
  it('matches ssh, https and path remotes by owner and name, in any case', () => {
    for (const url of [
      'git@github.com:Owner/Name.git',
      'ssh://git@github.com:22/owner/name.git',
      'https://github.com/owner/NAME',
      'https://user@github.com/owner/name.git/',
      'alias-host:owner/name.git',
      '/srv/git/owner/name.git',
    ]) {
      expect(remoteIsRepo(url, 'owner/name'), url).toBe(true);
    }
    for (const url of ['git@github.com:owner/other.git', 'https://github.com/name', '']) {
      expect(remoteIsRepo(url, 'owner/name'), url).toBe(false);
    }
  });
});

const GH_DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,3 +1,4 @@ export
 one
-two
+TWO
+--- not a header
 three
diff --git a/old name.txt b/new name.txt
similarity index 90%
rename from old name.txt
rename to new name.txt
@@ -1 +1 @@
-a
+b
diff --git a/gone.md b/gone.md
deleted file mode 100644
index 3333333..0000000
--- a/gone.md
+++ /dev/null
@@ -1,2 +0,0 @@
-x
-y
diff --git a/logo.png b/logo.png
new file mode 100644
index 0000000..4444444
Binary files /dev/null and b/logo.png differ
`;

describe('parseUnifiedDiff', () => {
  it('lists files with status and counts, and gives a file the lines its hunks show', () => {
    const files = parseUnifiedDiff(GH_DIFF);
    expect(files.map((f) => f.file)).toEqual([
      { path: 'src/app.ts', oldPath: null, status: 'M', additions: 2, deletions: 1, binary: false },
      {
        path: 'new name.txt',
        oldPath: 'old name.txt',
        status: 'R',
        additions: 1,
        deletions: 1,
        binary: false,
      },
      { path: 'gone.md', oldPath: null, status: 'D', additions: 0, deletions: 2, binary: false },
      {
        path: 'logo.png',
        oldPath: null,
        status: 'A',
        additions: null,
        deletions: null,
        binary: true,
      },
    ]);
    expect(patchSides(files[0]?.patch ?? '')).toEqual({
      original: '@@ -1,3 +1,4 @@ export\none\ntwo\nthree',
      modified: '@@ -1,3 +1,4 @@ export\none\nTWO\n--- not a header\nthree',
    });
  });
});

describe('pull request diff from the project clone', () => {
  let root: string;
  let work: string;
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mb-prdiff-'));
    const remote = join(root, 'remotes', 'Owner', 'Name.git');
    const author = join(root, 'author');
    work = join(root, 'work');
    mkdirSync(remote, { recursive: true });
    git(remote, 'init', '-q', '--bare', '-b', 'main');
    mkdirSync(author);
    git(author, 'init', '-q', '-b', 'main');
    git(author, 'config', 'user.email', 't@example.com');
    git(author, 'config', 'user.name', 't');
    writeFileSync(join(author, 'app.txt'), 'one\ntwo\n');
    git(author, 'add', '.');
    git(author, 'commit', '-q', '-m', 'first');
    git(author, 'push', '-q', remote, 'main');
    git(author, 'clone', '-q', remote, work);
    git(author, 'switch', '-q', '-c', 'pr');
    writeFileSync(join(author, 'app.txt'), 'one\nTWO\n');
    git(author, 'commit', '-q', '-am', 'pr');
    git(author, 'push', '-q', remote, 'pr:refs/pull/7/head');
    git(author, 'switch', '-q', 'main');
    writeFileSync(join(author, 'later.txt'), 'later\n');
    git(author, 'add', '.');
    git(author, 'commit', '-q', '-m', 'main moves on');
    git(author, 'push', '-q', remote, 'main');
    writeFileSync(join(work, 'app.txt'), 'unsaved edit\n');
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('fetches the PR into its own refs and diffs it against its base, leaving the checkout alone', async () => {
    const ghCalls: number[] = [];
    const useCases = makeGithubUseCases({
      io: () =>
        Promise.resolve({
          root: work,
          git: new GitCli(),
          fs: new NodeFileSystem(work),
          github: {
            pullRequestDiff: (_repo: string, number: number) => {
              ghCalls.push(number);
              return Promise.resolve({ ok: true, text: GH_DIFF });
            },
          },
        }),
    } as never);
    const headBefore = git(work, 'rev-parse', 'HEAD');

    const listed = await useCases.diff('w' as never, 'owner/name', 7, 'main');
    expect(listed).toEqual({
      ok: true,
      source: 'git',
      files: [
        { path: 'app.txt', oldPath: null, status: 'M', additions: 1, deletions: 1, binary: false },
      ],
      truncated: false,
    });
    const file = await useCases.diffFile('w' as never, 'owner/name', 7, 'main', 'app.txt');
    expect(file).toMatchObject({
      ok: true,
      original: { text: 'one\ntwo\n' },
      modified: { text: 'one\nTWO\n' },
    });
    expect(git(work, 'rev-parse', 'HEAD')).toBe(headBefore);
    expect(readFileSync(join(work, 'app.txt'), 'utf8')).toBe('unsaved edit\n');
    expect(git(work, 'status', '--porcelain')).toBe('M app.txt');
    expect(ghCalls).toEqual([]);

    const other = await useCases.diff('w' as never, 'owner/fork', 7, null);
    expect(other).toMatchObject({ ok: true, source: 'gh' });
    expect(ghCalls).toEqual([7]);
  });

  it('reads a merged PR, whose head the base already holds, from gh', async () => {
    const author = join(root, 'author');
    git(author, 'merge', '-q', '--no-ff', '-m', 'merge pr', 'pr');
    git(author, 'push', '-q', join(root, 'remotes', 'Owner', 'Name.git'), 'main');
    const ghCalls: number[] = [];
    const useCases = makeGithubUseCases({
      io: () =>
        Promise.resolve({
          root: work,
          git: new GitCli(),
          fs: new NodeFileSystem(work),
          github: {
            pullRequestDiff: (_repo: string, number: number) => {
              ghCalls.push(number);
              return Promise.resolve({ ok: true, text: GH_DIFF });
            },
          },
        }),
    } as never);
    expect(await useCases.diff('w' as never, 'owner/name', 7, 'main')).toMatchObject({
      ok: true,
      source: 'gh',
    });
    const path = parseUnifiedDiff(GH_DIFF)[0]?.file.path ?? '';
    const file = await useCases.diffFile('w' as never, 'owner/name', 7, 'main', path);
    expect(file.ok).toBe(true);
    expect(ghCalls).toEqual([7, 7]);
  });
});
