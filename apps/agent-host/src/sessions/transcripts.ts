import { access, copyFile, cp, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Claude Code's folder name for a project: every non-alphanumeric character becomes `-`. */
export const projectSlug = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-');

export const transcriptPath = (configDir: string, cwd: string, sessionId: string): string =>
  join(configDir, 'projects', projectSlug(cwd), `${sessionId}.jsonl`);

const exists = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * Makes a session's transcript resumable from `targetDir` (a Claude config directory), copying
 * it from the first of `sourceDirs` that has it, with its subagent folder. False when no copy
 * of the transcript exists.
 */
export const ensureTranscript = async (
  sessionId: string,
  cwd: string,
  targetDir: string,
  sourceDirs: readonly string[],
): Promise<boolean> => {
  const target = transcriptPath(targetDir, cwd, sessionId);
  if (await exists(target)) return true;
  for (const dir of sourceDirs) {
    const source = transcriptPath(dir, cwd, sessionId);
    if (source === target || !(await exists(source))) continue;
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const sessionDir = join(dirname(source), sessionId);
    if (await exists(sessionDir)) {
      await cp(sessionDir, join(dirname(target), sessionId), { recursive: true, force: false });
    }
    await copyFile(source, target);
    return true;
  }
  return false;
};
