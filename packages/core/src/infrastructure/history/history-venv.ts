// The Python environment history/embed.py runs in. It lives outside the release and outside
// ~/.cache, is built from the script's inline (PEP 723) metadata with uv, and is rebuilt only
// when that metadata changes. Running the script needs no uv process, so nothing holds uv's
// cache lock while embed, rank or the search helper runs.
// Erasable TypeScript only: the history command line runs this file from source.
/* eslint-disable @typescript-eslint/prefer-nullish-coalescing -- empty environment variables and messages fall through */

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const STAMP = 'modelboard-script-hash';
/** A lock file older than this whose owner can't be told apart from a live one is taken over. */
const STALE_LOCK_MS = 3 * 60 * 60 * 1000;
const LOCK_POLL_MS = 2000;

export class HistoryVenvError extends Error {}

/** sha256 of the script's `# /// script` block; the venv is rebuilt when it changes. */
export const scriptMetadataHash = (source: string): string => {
  const m = /^# \/\/\/ script\s*$([\s\S]*?)^# \/\/\/\s*$/m.exec(source);
  if (!m) throw new HistoryVenvError('the embedding script has no `# /// script` block');
  const body = (m[1] ?? '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l !== '')
    .join('\n');
  return createHash('sha256').update(body).digest('hex');
};

/** `$MODELBOARD_HISTORY_VENV`, else `$XDG_DATA_HOME/modelboard/history-venv`. */
export const historyVenvDir = (env: NodeJS.ProcessEnv = process.env): string =>
  env['MODELBOARD_HISTORY_VENV'] ||
  join(env['XDG_DATA_HOME'] || join(homedir(), '.local/share'), 'modelboard', 'history-venv');

export interface HistoryVenvOptions {
  /** history/embed.py. */
  script: string;
  /** Default historyVenvDir(env). */
  dir?: string;
  /** Default `uv`; needed only to build. */
  uv?: string;
  env?: NodeJS.ProcessEnv;
  /** Where uv's output goes while building: `inherit` shows it, `pipe` keeps its last line for errors. */
  output?: 'inherit' | 'pipe';
  /** Called when this process starts building, with the venv dir. */
  onBuild?: (dir: string) => void;
}

interface Resolved {
  script: string;
  dir: string;
  python: string;
  hash: string;
  uv: string;
  env: NodeJS.ProcessEnv;
  output: 'inherit' | 'pipe';
  onBuild: (dir: string) => void;
}

const resolve = (o: HistoryVenvOptions): Resolved => {
  const env = o.env ?? process.env;
  const dir = o.dir ?? historyVenvDir(env);
  let source: string;
  try {
    source = readFileSync(o.script, 'utf8');
  } catch (e) {
    throw new HistoryVenvError(`can't read ${o.script}: ${(e as Error).message}`);
  }
  return {
    script: o.script,
    dir,
    python: join(dir, 'bin', 'python'),
    hash: scriptMetadataHash(source),
    uv: o.uv ?? 'uv',
    env,
    output: o.output ?? 'pipe',
    onBuild: o.onBuild ?? (() => undefined),
  };
};

const isCurrent = (r: Resolved): boolean => {
  try {
    return existsSync(r.python) && readFileSync(join(r.dir, STAMP), 'utf8').trim() === r.hash;
  } catch {
    return false;
  }
};

const lockPath = (r: Resolved): string => `${r.dir}.lock`;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * Takes the build lock: a file next to the venv holding the builder's pid. Returns false while
 * a live builder holds it; a lock left by a dead one is removed. Two builders that both remove a
 * stale lock only build twice; each builds into its own temp dir.
 */
const tryLock = (r: Resolved): boolean => {
  const path = lockPath(r);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const fd = openSync(path, 'wx');
    writeFileSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw new HistoryVenvError(`can't lock ${path}: ${(e as Error).message}`);
    }
  }
  try {
    const pid = Number(readFileSync(path, 'utf8').trim());
    const stale = pid > 0 ? !alive(pid) : Date.now() - statSync(path).mtimeMs > STALE_LOCK_MS;
    if (stale) unlinkSync(path);
  } catch {
    // gone already, or another waiter removed it
  }
  return false;
};

const unlock = (r: Resolved): void => {
  try {
    unlinkSync(lockPath(r));
  } catch {
    // already gone
  }
};

/** Temp and replaced venvs a killed build left behind; called with the lock held. */
const leftovers = (r: Resolved): string[] => {
  const parent = dirname(r.dir);
  const name = basename(r.dir);
  try {
    return readdirSync(parent)
      .filter((f) => f.startsWith(`${name}.tmp-`) || f.startsWith(`${name}.old-`))
      .map((f) => join(parent, f));
  } catch {
    return [];
  }
};

const buildCommand = (r: Resolved, tmp: string): { args: string[]; env: NodeJS.ProcessEnv } => ({
  args: ['sync', '--quiet', '--script', r.script, '--active'],
  env: { ...r.env, VIRTUAL_ENV: tmp, UV_PROJECT_ENVIRONMENT: undefined },
});

const buildFailed = (
  r: Resolved,
  error: Error | undefined,
  status: number | null,
  /** null when uv's output was inherited. */
  stderr: string | null,
): HistoryVenvError => {
  if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
    return new HistoryVenvError(
      `${r.uv} not found on PATH; building the embedding venv needs uv (https://docs.astral.sh/uv/)`,
    );
  }
  const why =
    error?.message || (stderr ?? '').trim().split('\n').pop() || `uv exited ${String(status)}`;
  return new HistoryVenvError(`building the embedding venv at ${r.dir} failed: ${why}`);
};

/** Stamps the built venv and moves it into place; returns the replaced venv to remove, if any. */
const publish = (r: Resolved, tmp: string): string | null => {
  writeFileSync(join(tmp, STAMP), `${r.hash}\n`);
  let old: string | null = null;
  if (existsSync(r.dir)) {
    old = `${r.dir}.old-${randomUUID().slice(0, 8)}`;
    renameSync(r.dir, old);
  }
  renameSync(tmp, r.dir);
  return old;
};

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/**
 * The venv's python, built or rebuilt first when the script's metadata changed. Blocks while
 * building (minutes on a first run) or while another process builds.
 */
export const ensureHistoryVenvSync = (options: HistoryVenvOptions): string => {
  const r = resolve(options);
  while (!isCurrent(r)) {
    if (!tryLock(r)) {
      sleepSync(LOCK_POLL_MS);
      continue;
    }
    try {
      if (isCurrent(r)) break;
      for (const p of leftovers(r)) rmSync(p, { recursive: true, force: true });
      r.onBuild(r.dir);
      const tmp = `${r.dir}.tmp-${randomUUID().slice(0, 8)}`;
      const { args, env } = buildCommand(r, tmp);
      const b = spawnSync(r.uv, args, {
        env,
        stdio: ['ignore', r.output, r.output],
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      });
      if (b.error || b.status !== 0) {
        rmSync(tmp, { recursive: true, force: true });
        throw buildFailed(r, b.error, b.status, b.stderr);
      }
      const old = publish(r, tmp);
      if (old) rmSync(old, { recursive: true, force: true });
    } finally {
      unlock(r);
    }
  }
  return r.python;
};

/** ensureHistoryVenvSync without blocking the event loop. */
export const ensureHistoryVenv = async (options: HistoryVenvOptions): Promise<string> => {
  const r = resolve(options);
  while (!isCurrent(r)) {
    if (!tryLock(r)) {
      await new Promise((ok) => setTimeout(ok, LOCK_POLL_MS));
      continue;
    }
    try {
      if (isCurrent(r)) break;
      await Promise.all(leftovers(r).map((p) => rm(p, { recursive: true, force: true })));
      r.onBuild(r.dir);
      const tmp = `${r.dir}.tmp-${randomUUID().slice(0, 8)}`;
      const { args, env } = buildCommand(r, tmp);
      const { error, status, stderr } = await new Promise<{
        error: Error | undefined;
        status: number | null;
        stderr: string;
      }>((done) => {
        let tail = '';
        const c = spawn(r.uv, args, {
          env,
          stdio: ['ignore', r.output === 'pipe' ? 'ignore' : 'inherit', r.output],
        });
        c.stderr?.on('data', (d: Buffer) => {
          tail = (tail + d.toString()).slice(-4000);
        });
        c.on('error', (e) => {
          done({ error: e, status: null, stderr: tail });
        });
        c.on('close', (code) => {
          done({ error: undefined, status: code, stderr: tail });
        });
      });
      if (error || status !== 0) {
        await rm(tmp, { recursive: true, force: true });
        throw buildFailed(r, error, status, stderr);
      }
      const old = publish(r, tmp);
      if (old) await rm(old, { recursive: true, force: true });
    } finally {
      unlock(r);
    }
  }
  return r.python;
};
