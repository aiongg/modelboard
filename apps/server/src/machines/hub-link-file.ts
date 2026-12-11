import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { PairMachineResponse } from '@modelboard/shared';
import { MachineId, PairMachineResponse as PairResponseSchema, apiPaths } from '@modelboard/shared';
import { z } from 'zod';
import { normalizeHubUrl } from './link-protocol.ts';

/** What a machine keeps about its hub (hub-link.json, mode 0600). */
export const HubLinkRecord = z.object({
  hubUrl: z.string().min(1),
  machineId: MachineId,
  name: z.string().min(1),
  credential: z.string().min(32),
});
export type HubLinkRecord = z.infer<typeof HubLinkRecord>;

/** hub-link.json exists but cannot be read or holds no valid record. Names no contents. */
export class HubLinkFileError extends Error {
  constructor(readonly reason: string) {
    super(`The hub link file cannot be used (${reason})`);
    this.name = 'HubLinkFileError';
  }
}

/**
 * The record and the file's mtime, or null when there is no file. Throws `HubLinkFileError`
 * for any other failure, which must not read as "no hub": that would end the pairing.
 */
export const readHubLinkFile = async (
  path: string,
): Promise<{ record: HubLinkRecord; mtimeMs: number } | null> => {
  let mtimeMs: number;
  let text: string;
  try {
    mtimeMs = (await stat(path)).mtimeMs;
    text = await readFile(path, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    throw new HubLinkFileError(code ?? 'unreadable');
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The parser's message quotes the text, which holds the credential.
    throw new HubLinkFileError('not JSON');
  }
  const parsed = HubLinkRecord.safeParse(json);
  if (!parsed.success) throw new HubLinkFileError('not a hub link');
  return { record: parsed.data, mtimeMs };
};

/** Written whole and renamed into place, so a reader never sees half a file. Returns the mtime. */
export const writeHubLinkFile = async (path: string, record: HubLinkRecord): Promise<number> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
  return (await stat(path)).mtimeMs;
};

/** Removes the file only while it still holds `credential`: a newer pairing stays. */
export const removeHubLinkFile = async (path: string, credential?: string): Promise<void> => {
  if (credential !== undefined) {
    const current = await readHubLinkFile(path).catch(() => undefined);
    if (current?.record.credential !== credential) return;
  }
  await unlink(path).catch(() => undefined);
};

/** `refused`: the hub turned the code down. `unreachable`: no usable answer from the hub. */
export class PairingError extends Error {
  constructor(
    readonly reason: 'refused' | 'unreachable',
    message: string,
  ) {
    super(message);
    this.name = 'PairingError';
  }
}

const PAIR_TIMEOUT_MS = 20_000;

/**
 * Trades a pairing code from the hub at `hubUrl` for this machine's id and credential. Throws
 * `InvalidHubUrlError` or `PairingError`.
 */
export const pairWithHub = async (
  hubUrl: string,
  code: string,
  name: string,
): Promise<{ hubUrl: string } & PairMachineResponse> => {
  const base = normalizeHubUrl(hubUrl);
  let res: Response;
  try {
    res = await fetch(`${base}${apiPaths.pairMachine()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, name }),
      redirect: 'error',
      signal: AbortSignal.timeout(PAIR_TIMEOUT_MS),
    });
  } catch {
    throw new PairingError('unreachable', `Cannot reach ${base}`);
  }
  if (res.status === 401) {
    throw new PairingError('refused', 'The hub does not know this code; it may be used or expired');
  }
  if (res.status === 429)
    throw new PairingError('refused', 'Too many attempts; wait a little and retry');
  if (!res.ok) throw new PairingError('unreachable', `The hub answered ${res.status}`);
  const parsed = PairResponseSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new PairingError('unreachable', 'The hub sent an unexpected answer');
  return { hubUrl: base, ...parsed.data };
};
