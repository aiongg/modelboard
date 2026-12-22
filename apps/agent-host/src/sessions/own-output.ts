import { realpath } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { PermissionAsk } from '../runtime/agent-runtime.ts';
import { readOnlyCommandPaths } from './read-only-command.ts';
import { transcriptPath } from './transcripts.ts';

export interface OwnSession {
  sessionId: string | null;
  configDir: string;
  /** The project folder. */
  cwd: string;
}

/** How Claude Code words the prompt for a file under its config folder. */
const SENSITIVE_FILE = /^Claude requested permissions to edit (\/.+?) which is a sensitive file\./;

/** Whether the request is about a Bash command and a file under Claude Code's config folder. */
export const asksForSensitiveFile = (ask: PermissionAsk): boolean =>
  ask.toolName === 'Bash' && ask.askRule !== true && SENSITIVE_FILE.test(ask.reason ?? '');

const isInside = (path: string, folder: string): boolean => path.startsWith(folder + sep);

/**
 * Whether a permission request is only for reading output that Claude Code saved for this very
 * session (`<config dir>/projects/<project>/<session>/tool-results`). Claude Code takes a `sed` of
 * such a file for a possible edit. The command may also read visible files of the project, as it
 * may without asking. False whenever that is not certain.
 */
export const readsOwnOutput = async (ask: PermissionAsk, session: OwnSession): Promise<boolean> => {
  const { sessionId, configDir, cwd } = session;
  if (!asksForSensitiveFile(ask)) return false;
  const command = ask.input['command'];
  const file = SENSITIVE_FILE.exec(ask.reason ?? '')?.[1];
  if (sessionId === null || file === undefined || typeof command !== 'string') return false;
  const paths = readOnlyCommandPaths(command);
  if (!paths) return false;
  try {
    // The folder itself must not be a link, so only what is above the session is resolved.
    const sessions = await realpath(dirname(transcriptPath(configDir, cwd, sessionId)));
    const output = join(sessions, sessionId, 'tool-results');
    if ((await realpath(output)) !== output) return false;
    if (!isInside(await realpath(file), output)) return false;
    const project = await realpath(cwd);
    // A project folder that holds the config folder would let in other sessions' files.
    const projectReadable = !isInside(output, project) && project !== output;
    const allowed = (path: string): boolean => {
      if (path === output || isInside(path, output)) return true;
      if (!projectReadable || (path !== project && !isInside(path, project))) return false;
      return !relative(project, path)
        .split(sep)
        .some((part) => part.startsWith('.'));
    };
    const real = await Promise.all(paths.map((path) => realpath(path)));
    return real.every(allowed);
  } catch {
    // A path that does not resolve.
    return false;
  }
};
