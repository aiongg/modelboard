import { execFile } from 'node:child_process';
import { DIFF_FILES_MAX, GitRef } from '@modelboard/shared';
import type { DiffFile, DiffSide, GitBranch } from '@modelboard/shared';
import type { GitDiffFiles, GitRange, GitResult, GitSource } from '../domain/ports.ts';

/** `git hash-object -t tree /dev/null`: what a repository without commits is compared against. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbfaf3e';
/** Untracked files are counted one by one, so only this many are. */
const UNTRACKED_COUNTED_MAX = 100;
const LIST_MAX_BYTES = 16 * 1024 * 1024;
/** A fetch of a pull request's commits may take a while on a slow link. */
const FETCH_TIMEOUT_MS = 60_000;
const REMOTE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

interface RunResult {
  code: number | string | null;
  stdout: string;
  stderr: string;
  /** Output went over `maxBuffer`. */
  overflow: boolean;
  /** Stopped at the timeout. */
  killed: boolean;
}

/** Fixed options of every call: no pager, no colour, no external diff or textconv programs. */
const GIT_OPTIONS = ['--no-pager', '-c', 'core.quotepath=off', '-c', 'diff.external='];

const failed = (message: string): { ok: false; reason: 'failed'; message: string } => ({
  ok: false,
  reason: 'failed',
  message,
});

/** Runs `git` without a shell, one process per call, with a timeout. */
export class GitCli implements GitSource {
  readonly #command: string;
  readonly #timeoutMs: number;

  readonly #fetchTimeoutMs: number;
  /** Fetches running now, by folder and refs: the same fetch asked twice runs once. */
  readonly #fetching = new Map<string, Promise<GitResult<void>>>();

  constructor(command = 'git', timeoutMs = 10_000, fetchTimeoutMs = FETCH_TIMEOUT_MS) {
    this.#command = command;
    this.#timeoutMs = timeoutMs;
    this.#fetchTimeoutMs = fetchTimeoutMs;
  }

  #run(
    cwd: string,
    args: readonly string[],
    maxBuffer = LIST_MAX_BYTES,
    timeout = this.#timeoutMs,
  ): Promise<RunResult> {
    return new Promise((resolve) => {
      execFile(
        this.#command,
        [...GIT_OPTIONS, ...args],
        {
          cwd,
          timeout,
          maxBuffer,
          encoding: 'utf8',
          env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
        },
        (error, stdout, stderr) => {
          const err = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
          resolve({
            code: err === null ? 0 : (err.code ?? 'error'),
            stdout,
            stderr,
            overflow: err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
            killed: err?.killed === true,
          });
        },
      );
    });
  }

  async #isRepo(cwd: string): Promise<GitResult<true>> {
    const result = await this.#run(cwd, ['rev-parse', '--is-inside-work-tree']);
    if (result.code === 'ENOENT') return failed('git is not installed');
    if (result.code === 0 && result.stdout.trim() === 'true') return { ok: true, value: true };
    return { ok: false, reason: 'not_git', message: 'This folder is not a git repository' };
  }

  /** The commit a name points to, or null. The name has been checked not to look like an option. */
  async #commit(cwd: string, ref: string): Promise<string | null> {
    if (!GitRef.safeParse(ref).success) return null;
    const result = await this.#run(cwd, [
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      `${ref}^{commit}`,
    ]);
    const sha = result.stdout.trim();
    return result.code === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
  }

  async #defaultBranch(cwd: string): Promise<string | null> {
    for (const name of ['main', 'master']) {
      const result = await this.#run(cwd, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${name}`,
      ]);
      if (result.code === 0) return name;
    }
    return null;
  }

  /** The commits both sides of a range stand for, or why they can't be resolved. */
  async #resolve(
    cwd: string,
    range: GitRange,
  ): Promise<
    GitResult<{
      baseName: string | null;
      headName: string | null;
      baseSha: string | null;
      headSha: string | null;
      mergeBase: string | null;
    }>
  > {
    const repo = await this.#isRepo(cwd);
    if (!repo.ok) return repo;
    if (range.base === null && range.head === null) {
      const head = await this.#commit(cwd, 'HEAD');
      return {
        ok: true,
        value: {
          baseName: null,
          headName: null,
          baseSha: head ?? EMPTY_TREE,
          headSha: null,
          mergeBase: head ?? EMPTY_TREE,
        },
      };
    }
    const baseName = range.base ?? (await this.#defaultBranch(cwd));
    if (baseName === null) {
      return {
        ok: false,
        reason: 'bad_ref',
        message: 'This repository has no main or master branch',
      };
    }
    const headName = range.head ?? 'HEAD';
    const [baseSha, headSha] = await Promise.all([
      this.#commit(cwd, baseName),
      this.#commit(cwd, headName),
    ]);
    if (baseSha === null) {
      return {
        ok: false,
        reason: 'bad_ref',
        message: `${baseName} is not a branch or commit here`,
      };
    }
    if (headSha === null) {
      return {
        ok: false,
        reason: 'bad_ref',
        message: `${headName} is not a branch or commit here`,
      };
    }
    const mb = await this.#run(cwd, ['merge-base', baseSha, headSha]);
    const mergeBase = mb.stdout.trim();
    if (mb.code !== 0 || mergeBase === '') {
      return failed(`${baseName} and ${headName} have no common ancestor`);
    }
    return {
      ok: true,
      value: { baseName, headName: range.head ?? 'HEAD', baseSha, headSha, mergeBase },
    };
  }

  async branches(cwd: string): Promise<GitResult<GitBranch[]>> {
    const repo = await this.#isRepo(cwd);
    if (!repo.ok) return repo;
    const result = await this.#run(cwd, [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(HEAD)%09%(committerdate:iso-strict)%09%(refname:short)',
      'refs/heads',
    ]);
    if (result.code !== 0) return failed(result.stderr.trim() || 'Could not list branches');
    const branches = result.stdout
      .split('\n')
      .filter((line) => line !== '')
      .map((line): GitBranch => {
        const [mark = '', committedAt = '', ...name] = line.split('\t');
        return { name: name.join('\t'), committedAt, current: mark === '*' };
      });
    return { ok: true, value: branches };
  }

  /** Arguments that make `git diff` compare a range, as a list of what comes before `--`. */
  static #rangeArgs(resolved: {
    baseSha: string | null;
    headSha: string | null;
    mergeBase: string | null;
  }): string[] {
    return resolved.headSha === null
      ? [resolved.baseSha ?? EMPTY_TREE]
      : [`${resolved.baseSha ?? ''}...${resolved.headSha}`];
  }

  async files(cwd: string, range: GitRange): Promise<GitResult<GitDiffFiles>> {
    const resolved = await this.#resolve(cwd, range);
    if (!resolved.ok) return resolved;
    const r = resolved.value;
    const rangeArgs = GitCli.#rangeArgs(r);
    const common = [
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '-M',
      '--relative',
      '-z',
    ];
    const [status, numstat] = await Promise.all([
      this.#run(cwd, [...common, '--name-status', ...rangeArgs, '--']),
      this.#run(cwd, [...common, '--numstat', ...rangeArgs, '--']),
    ]);
    if (status.code !== 0 || numstat.code !== 0) {
      return failed((status.stderr || numstat.stderr).trim() || 'git diff failed');
    }
    const files = parseNumstat(numstat.stdout, parseNameStatus(status.stdout));
    if (r.headSha === null) {
      const untracked = await this.#untracked(cwd, new Set(files.map((f) => f.path)));
      if (!untracked.ok) return untracked;
      files.push(...untracked.value);
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const truncated = files.length > DIFF_FILES_MAX;
    return {
      ok: true,
      value: {
        base: r.baseName,
        head: r.headName,
        openable: r.headSha === null || (await this.#isCheckedOut(cwd, r.headName)),
        files: files.slice(0, DIFF_FILES_MAX),
        truncated,
      },
    };
  }

  async #isCheckedOut(cwd: string, name: string | null): Promise<boolean> {
    if (name === null) return true;
    const current = await this.#run(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
    return name === 'HEAD' || (current.code === 0 && current.stdout.trim() === name);
  }

  async #untracked(cwd: string, known: ReadonlySet<string>): Promise<GitResult<DiffFile[]>> {
    const list = await this.#run(cwd, ['ls-files', '--others', '--exclude-standard', '-z']);
    if (list.code !== 0) return failed(list.stderr.trim() || 'git ls-files failed');
    const paths = list.stdout.split('\0').filter((p) => p !== '' && !known.has(p));
    const files: DiffFile[] = [];
    for (const [index, path] of paths.entries()) {
      let additions: number | null = null;
      let binary = false;
      if (index < UNTRACKED_COUNTED_MAX) {
        // Exits 1 when the files differ, which they always do here.
        const count = await this.#run(cwd, [
          'diff',
          '--no-index',
          '--no-ext-diff',
          '--numstat',
          '--',
          '/dev/null',
          path,
        ]);
        const [add = ''] = count.stdout.split('\t');
        binary = add === '-';
        additions = /^\d+$/.test(add) ? Number(add) : null;
      }
      files.push({
        path,
        oldPath: null,
        status: 'A',
        additions,
        deletions: additions === null ? null : 0,
        binary,
        untracked: true,
      });
    }
    return { ok: true, value: files };
  }

  async patch(
    cwd: string,
    range: GitRange,
    file: DiffFile,
    maxBytes: number,
  ): Promise<GitResult<string | null>> {
    const resolved = await this.#resolve(cwd, range);
    if (!resolved.ok) return resolved;
    const r = resolved.value;
    const paths = file.oldPath === null ? [file.path] : [file.oldPath, file.path];
    const untracked =
      r.headSha === null && file.status === 'A' && !(await this.#tracked(cwd, file.path));
    const args = untracked
      ? ['diff', '--no-index', '--no-color', '--no-ext-diff', '--', '/dev/null', file.path]
      : [
          'diff',
          '--no-color',
          '--no-ext-diff',
          '--no-textconv',
          '-M',
          '--relative',
          ...GitCli.#rangeArgs(r),
          '--',
          ...paths,
        ];
    const result = await this.#run(cwd, args, maxBytes);
    if (result.overflow) return { ok: true, value: null };
    // `--no-index` exits 1 when the files differ.
    if (result.code !== 0 && !(untracked && result.code === 1)) {
      return failed(result.stderr.trim() || 'git diff failed');
    }
    return { ok: true, value: result.stdout };
  }

  async #tracked(cwd: string, path: string): Promise<boolean> {
    const result = await this.#run(cwd, ['ls-files', '--error-unmatch', '-z', '--', path]);
    return result.code === 0;
  }

  async blob(
    cwd: string,
    range: GitRange,
    side: 'old' | 'new',
    path: string,
    maxBytes: number,
  ): Promise<GitResult<DiffSide>> {
    const resolved = await this.#resolve(cwd, range);
    if (!resolved.ok) return resolved;
    const sha = side === 'old' ? resolved.value.mergeBase : resolved.value.headSha;
    if (sha === null || sha === EMPTY_TREE) return { ok: true, value: missing };
    const exists = await this.#run(cwd, ['cat-file', '-e', `${sha}:./${path}`]);
    if (exists.code !== 0) return { ok: true, value: missing };
    const result = await this.#run(cwd, ['show', `${sha}:./${path}`], maxBytes);
    if (result.overflow) return { ok: true, value: { text: null, binary: false, tooLarge: true } };
    if (result.code !== 0) return failed(result.stderr.trim() || 'git show failed');
    return { ok: true, value: sideOf(result.stdout) };
  }

  async headInBase(cwd: string, range: GitRange): Promise<GitResult<boolean>> {
    const resolved = await this.#resolve(cwd, range);
    if (!resolved.ok) return resolved;
    const { headSha, mergeBase } = resolved.value;
    return { ok: true, value: headSha !== null && headSha === mergeBase };
  }

  async remoteUrl(cwd: string, remote: string): Promise<string | null> {
    if (!REMOTE_NAME.test(remote)) return null;
    const result = await this.#run(cwd, ['config', '--get', `remote.${remote}.url`]);
    const url = result.stdout.trim();
    return result.code === 0 && url !== '' ? url : null;
  }

  fetchRefs(
    cwd: string,
    remote: string,
    refs: readonly { source: string; target: string }[],
  ): Promise<GitResult<void>> {
    const valid = (ref: string): boolean => GitRef.safeParse(ref).success && !ref.includes(':');
    if (!REMOTE_NAME.test(remote) || !refs.every((r) => valid(r.source))) {
      return Promise.resolve(failed('Not a valid remote or branch name'));
    }
    if (!refs.every((r) => r.target.startsWith('refs/') && valid(r.target))) {
      return Promise.resolve(failed('Not a valid local ref'));
    }
    const refspecs = refs.map((r) => `+${r.source}:${r.target}`);
    const key = [cwd, remote, ...refspecs].join('\0');
    const running = this.#fetching.get(key);
    if (running) return running;
    const result = this.#fetch(cwd, remote, refspecs).finally(() => {
      this.#fetching.delete(key);
    });
    this.#fetching.set(key, result);
    return result;
  }

  async #fetch(cwd: string, remote: string, refspecs: readonly string[]): Promise<GitResult<void>> {
    const repo = await this.#isRepo(cwd);
    if (!repo.ok) return repo;
    const result = await this.#run(
      cwd,
      [
        // No background maintenance or gc started by this fetch.
        '-c',
        'maintenance.auto=false',
        '-c',
        'gc.auto=0',
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--recurse-submodules=no',
        '--end-of-options',
        remote,
        ...refspecs,
      ],
      LIST_MAX_BYTES,
      this.#fetchTimeoutMs,
    );
    if (result.code === 0) return { ok: true, value: undefined };
    if (result.killed) return failed('git fetch did not finish in time');
    const text = result.stderr.trim();
    if (/couldn't find remote ref/i.test(text)) {
      return { ok: false, reason: 'bad_ref', message: text.split('\n')[0] ?? text };
    }
    return failed(text === '' ? 'git fetch failed' : (text.split('\n')[0] ?? text));
  }
}

const missing: DiffSide = { text: null, binary: false, tooLarge: false };

/** A side from its decoded bytes: binary when it holds a NUL. */
export const sideOf = (text: string): DiffSide =>
  text.includes('\0')
    ? { text: null, binary: true, tooLarge: false }
    : { text, binary: false, tooLarge: false };

type StatusEntry = Pick<DiffFile, 'status' | 'oldPath'>;

/** `git diff --name-status -z`: `X\0path\0`, or `Rnn\0old\0new\0` for renames and copies. */
const parseNameStatus = (output: string): Map<string, StatusEntry> => {
  const fields = output.split('\0');
  const entries = new Map<string, StatusEntry>();
  for (let i = 0; i < fields.length;) {
    const code = fields[i] ?? '';
    if (code === '') break;
    if (code.startsWith('R') || code.startsWith('C')) {
      const [from = '', to = ''] = [fields[i + 1], fields[i + 2]];
      entries.set(to, {
        status: code.startsWith('R') ? 'R' : 'A',
        oldPath: code.startsWith('R') ? from : null,
      });
      i += 3;
    } else {
      const path = fields[i + 1] ?? '';
      entries.set(path, { status: code === 'A' ? 'A' : code === 'D' ? 'D' : 'M', oldPath: null });
      i += 2;
    }
  }
  return entries;
};

/** `git diff --numstat -z`: `add\tdel\tpath\0`, or `add\tdel\t\0old\0new\0` for renames. */
const parseNumstat = (output: string, statuses: ReadonlyMap<string, StatusEntry>): DiffFile[] => {
  const fields = output.split('\0');
  const files: DiffFile[] = [];
  for (let i = 0; i < fields.length;) {
    const head = fields[i] ?? '';
    if (head === '') break;
    const [add = '', del = '', ...rest] = head.split('\t');
    let path = rest.join('\t');
    if (path === '') {
      path = fields[i + 2] ?? '';
      i += 3;
    } else {
      i += 1;
    }
    const binary = add === '-';
    const status = statuses.get(path);
    files.push({
      path,
      oldPath: status?.oldPath ?? null,
      status: status?.status ?? 'M',
      additions: binary ? null : Number(add),
      deletions: binary ? null : Number(del),
      binary,
    });
  }
  return files;
};

/** For processes and tests that never read git. */
export const NO_GIT: GitSource = {
  branches: () =>
    Promise.resolve({ ok: false, reason: 'failed', message: 'git is not available here' }),
  files: () =>
    Promise.resolve({ ok: false, reason: 'failed', message: 'git is not available here' }),
  patch: () =>
    Promise.resolve({ ok: false, reason: 'failed', message: 'git is not available here' }),
  blob: () =>
    Promise.resolve({ ok: false, reason: 'failed', message: 'git is not available here' }),
  headInBase: () =>
    Promise.resolve({ ok: false, reason: 'failed', message: 'git is not available here' }),
  remoteUrl: () => Promise.resolve(null),
  fetchRefs: () =>
    Promise.resolve({ ok: false, reason: 'failed', message: 'git is not available here' }),
};
