import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Where the agent host listens when `AGENT_HOST_SOCKET` is unset; the server and the host must
 * agree on it. macOS has no XDG runtime directory, its temporary directories are cleaned up, and
 * socket paths there are limited to 103 bytes, so the sockets go in a short folder in the home
 * directory.
 */
export const defaultSocketPath = (
  xdgRuntimeDir: string | undefined,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string => {
  if (xdgRuntimeDir === undefined && platform === 'darwin') {
    return join(home, '.modelboard', 'run', 'agent-host.sock');
  }
  const runtimeDir = xdgRuntimeDir ?? `/run/user/${String(process.getuid?.() ?? 0)}`;
  return join(runtimeDir, 'modelboard', 'agent-host.sock');
};
