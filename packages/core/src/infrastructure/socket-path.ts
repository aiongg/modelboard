import { chmodSync, mkdirSync, unlinkSync } from 'node:fs';
import type { Server } from 'node:http';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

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

/**
 * The server's peer api (see `peer.ts` in shared) beside the agent host's socket, so instances
 * with their own host socket have their own: a unix socket, and the secret callers send.
 */
export const peerApiFiles = (agentHostSocket: string): { socket: string; secret: string } => {
  const stem = basename(agentHostSocket).replace(/\.sock$/, '');
  const dir = dirname(agentHostSocket);
  return { socket: join(dir, `${stem}.peer.sock`), secret: join(dir, `${stem}.peer-secret`) };
};

/** sun_path holds 108 bytes on Linux and 104 on macOS, including the terminating NUL. */
const SOCKET_PATH_MAX = process.platform === 'darwin' ? 103 : 107;

/** True when something accepts connections on the socket. */
export const socketInUse = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection(path);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });

/**
 * Listens on a unix socket in a directory only the owner can enter, replacing a socket left
 * behind by a process that died. Refuses to start when another process is listening.
 */
export const listenOnSocket = async (server: Server, path: string): Promise<void> => {
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX) {
    throw new Error(`Socket path longer than ${String(SOCKET_PATH_MAX)} bytes: ${path}`);
  }
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  if (await socketInUse(path)) throw new Error(`Another process is listening on ${path}`);
  try {
    unlinkSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
  chmodSync(path, 0o600);
};
