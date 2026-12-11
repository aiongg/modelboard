import { readFile, stat } from 'node:fs/promises';
import { MachineId, untildify } from '@modelboard/shared';
import type { Logger } from 'pino';
import { z } from 'zod';

const MachineEntry = z
  .object({
    id: MachineId,
    name: z.string().trim().min(1).max(100),
    /** Unix socket that reaches the machine's api, e.g. the hub end of an ssh tunnel. */
    socket: z.string().min(1).optional(),
    /** Base URL of the machine's api server; only its origin is used. */
    url: z.url({ protocol: /^https?$/ }).optional(),
    /** The machine's machine-token. */
    token: z.string().min(1),
  })
  .refine((m) => (m.socket === undefined) !== (m.url === undefined), {
    error: 'Give a machine either socket or url',
  });

const MachinesFileContents = z
  .array(MachineEntry)
  .refine((list) => new Set(list.map((m) => m.id)).size === list.length, {
    error: 'Machine ids must be unique',
  });

export type MachineTarget =
  | { kind: 'socket'; socketPath: string }
  | { kind: 'url'; protocol: 'http:' | 'https:'; hostname: string; port: number };

export interface Machine {
  id: MachineId;
  name: string;
  token: string;
  target: MachineTarget;
}

/** The machines this instance passes requests through to. */
export interface MachineDirectory {
  list(): Promise<readonly Machine[]>;
}

const toMachine = (entry: z.infer<typeof MachineEntry>, home: string): Machine => {
  let target: MachineTarget;
  if (entry.socket !== undefined) {
    target = { kind: 'socket', socketPath: untildify(entry.socket, home) };
  } else {
    const url = new URL(entry.url ?? '');
    const protocol = url.protocol === 'https:' ? 'https:' : 'http:';
    const port = url.port === '' ? (protocol === 'https:' ? 443 : 80) : Number(url.port);
    // URL keeps IPv6 hosts bracketed; the http client wants them bare.
    target = { kind: 'url', protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), port };
  }
  return { id: entry.id, name: entry.name, token: entry.token, target };
};

/**
 * machines.json, re-read only when its mtime changes, so edits apply without a restart.
 * A missing file means no machines; a malformed one is logged and also means none.
 */
export class MachinesFile implements MachineDirectory {
  #cache: { mtimeMs: number; machines: readonly Machine[] } | undefined;

  constructor(
    readonly path: string,
    private readonly home: string,
    private readonly logger: Logger,
  ) {}

  async list(): Promise<readonly Machine[]> {
    let info;
    try {
      info = await stat(this.path);
    } catch {
      this.#cache = undefined;
      return [];
    }
    if (this.#cache?.mtimeMs !== info.mtimeMs) {
      if ((info.mode & 0o077) !== 0) {
        this.logger.warn({ path: this.path }, 'machines file holds tokens; make it mode 0600');
      }
      let machines: readonly Machine[] = [];
      try {
        const parsed = MachinesFileContents.safeParse(
          JSON.parse(await readFile(this.path, 'utf8')),
        );
        if (parsed.success) {
          machines = parsed.data.map((entry) => toMachine(entry, this.home));
          for (const { id, target } of machines) {
            if (
              target.kind === 'url' &&
              target.protocol === 'http:' &&
              !['localhost', '127.0.0.1', '::1'].includes(target.hostname)
            ) {
              this.logger.warn({ id }, 'machine url is plain http: its token crosses the network');
            }
          }
        } else {
          const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
          this.logger.error({ path: this.path, issues }, 'machines file is invalid; ignoring it');
        }
      } catch {
        // The parse error quotes the file, tokens included, so it is not logged.
        this.logger.error({ path: this.path }, 'machines file is not valid JSON; ignoring it');
      }
      this.#cache = { mtimeMs: info.mtimeMs, machines };
    }
    return this.#cache.machines;
  }
}
