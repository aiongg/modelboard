import { copyFile, cp, mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Claude Code's folder name for a project: every non-alphanumeric character becomes `-`. */
export const projectSlug = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-');

export const transcriptPath = (configDir: string, cwd: string, sessionId: string): string =>
  join(configDir, 'projects', projectSlug(cwd), `${sessionId}.jsonl`);

const sizeOf = async (path: string): Promise<{ size: number; dev: number; ino: number } | null> => {
  try {
    const { size, dev, ino } = await stat(path);
    return { size, dev, ino };
  } catch {
    return null;
  }
};

/**
 * Makes a session's transcript resumable from `targetDir` (a Claude config directory). The
 * newest copy is the one in `recordedDir`, the directory the session last ran in; without one
 * (or when it is gone) the largest copy among `targetDir` and `sourceDirs` is. The newest copy
 * replaces the target's, with its subagent folder: after an account switch A→B→A, A's copy is
 * stale. False when no copy of the transcript exists.
 */
export const ensureTranscript = async (
  sessionId: string,
  cwd: string,
  targetDir: string,
  sourceDirs: readonly string[],
  recordedDir: string | null = null,
): Promise<boolean> => {
  const target = transcriptPath(targetDir, cwd, sessionId);
  let source: string | null = null;
  let found: Awaited<ReturnType<typeof sizeOf>> = null;
  if (recordedDir !== null) {
    source = transcriptPath(recordedDir, cwd, sessionId);
    found = await sizeOf(source);
  }
  if (found === null) {
    source = null;
    for (const dir of [targetDir, ...sourceDirs]) {
      const path = transcriptPath(dir, cwd, sessionId);
      const copy = await sizeOf(path);
      if (copy !== null && (found === null || copy.size > found.size)) {
        source = path;
        found = copy;
      }
    }
  }
  if (source === null || found === null) return false;
  const current = await sizeOf(target);
  // Config dirs may share one projects folder: then the source is the target.
  if (source === target || (current?.dev === found.dev && current.ino === found.ino)) return true;
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const sessionDir = join(dirname(source), sessionId);
  if ((await sizeOf(sessionDir)) !== null) {
    await cp(sessionDir, join(dirname(target), sessionId), { recursive: true, force: true });
  }
  await copyFile(source, target);
  return true;
};
