import { copyFile, cp, mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AccountDirectory } from '@modelboard/core';
import type { Logger } from 'pino';

/** Claude Code's folder name for a project: every non-alphanumeric character becomes `-`. */
export const projectSlug = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-');

export const transcriptPath = (configDir: string, cwd: string, sessionId: string): string =>
  join(configDir, 'projects', projectSlug(cwd), `${sessionId}.jsonl`);

interface FileStat {
  size: number;
  mtimeMs: number;
  dev: number;
  ino: number;
}

const fileStat = async (path: string): Promise<FileStat | null> => {
  try {
    const s = await stat(path);
    return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs, dev: s.dev, ino: s.ino } : null;
  } catch {
    return null;
  }
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * The config dir a session on `account` runs in. A null account is the machine's active one, as
 * the account list marks it; null (Claude's default dir) when none is active or the list fails.
 */
export const sessionConfigDir = async (
  accounts: AccountDirectory,
  account: string | null,
  logger: Pick<Logger, 'warn'>,
): Promise<string | null> => {
  if (account !== null) return accounts.configDir(account);
  try {
    const active = (await accounts.list()).find((a) => a.active);
    return active === undefined ? null : await accounts.configDir(active.name);
  } catch (err) {
    logger.warn({ err }, 'finding the active account failed');
    return null;
  }
};

/** Every Claude config directory a session file may be in: the default one, then each account's. */
export const accountConfigDirs = async (
  accounts: AccountDirectory,
  defaultDir: string,
  logger: Pick<Logger, 'warn'>,
): Promise<string[]> => (await namedConfigDirs(accounts, defaultDir, logger)).map((d) => d.dir);

/** Like accountConfigDirs, with the account each directory belongs to (null: the default one). */
export const namedConfigDirs = async (
  accounts: AccountDirectory,
  defaultDir: string,
  logger: Pick<Logger, 'warn'>,
): Promise<{ account: string | null; dir: string }[]> => {
  try {
    const list = await accounts.list();
    const dirs = await Promise.all(
      list.map(async (a) => ({ account: a.name, dir: await accounts.configDir(a.name) })),
    );
    return [{ account: null, dir: defaultDir }, ...dirs];
  } catch (err) {
    logger.warn({ err }, 'listing accounts failed');
    return [{ account: null, dir: defaultDir }];
  }
};

/**
 * The newest copy of a session's file: the one in `recordedDir`, the config dir the session
 * last ran in, if it is there; else the most recently modified copy among `dirs` (the first on a tie). Null
 * when no copy exists.
 */
export const findSessionFile = async (
  sessionId: string,
  cwd: string,
  recordedDir: string | null,
  dirs: readonly string[],
): Promise<string | null> => {
  if (recordedDir !== null) {
    const recorded = transcriptPath(recordedDir, cwd, sessionId);
    if (await fileStat(recorded)) return recorded;
  }
  const paths = [...new Set(dirs.map((dir) => transcriptPath(dir, cwd, sessionId)))];
  const stats = await Promise.all(paths.map(fileStat));
  let best: string | null = null;
  let bestTime = -1;
  stats.forEach((found, i) => {
    if (found && found.mtimeMs > bestTime) {
      best = paths[i] ?? null;
      bestTime = found.mtimeMs;
    }
  });
  return best;
};

/**
 * Makes a session's transcript resumable from `targetDir` (a Claude config directory): the
 * newest copy (see `findSessionFile`) replaces the target's, with its subagent folder. After an
 * account switch A→B→A, A's copy is stale. False when no copy of the transcript exists.
 */
export const ensureTranscript = async (
  sessionId: string,
  cwd: string,
  targetDir: string,
  sourceDirs: readonly string[],
  recordedDir: string | null = null,
): Promise<boolean> => {
  const source = await findSessionFile(sessionId, cwd, recordedDir, [targetDir, ...sourceDirs]);
  if (source === null) return false;
  const target = transcriptPath(targetDir, cwd, sessionId);
  if (source === target) return true;
  const [from, to] = await Promise.all([fileStat(source), fileStat(target)]);
  // Config dirs may share one projects folder: then the source is the target.
  if (from && to?.dev === from.dev && to.ino === from.ino) return true;
  // With no recorded dir, a newer copy already in the target is the one the session ran from.
  if (recordedDir === null && from && to && to.mtimeMs > from.mtimeMs) return true;
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const sessionDir = join(dirname(source), sessionId);
  if (await exists(sessionDir)) {
    await cp(sessionDir, join(dirname(target), sessionId), { recursive: true, force: true });
  }
  await copyFile(source, target);
  return true;
};
