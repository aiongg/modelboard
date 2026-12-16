import type { IncomingMessage } from 'node:http';
import { ManagedAccountsResponse, QuotaResponse } from '@modelboard/shared';
import type { Account, AccountQuota, MachineId } from '@modelboard/shared';
import type { MachineAccountSource } from '../supervisor/auto-account.ts';
import type { InternalApi } from './internal-api.ts';

/** How long a machine's answer is used again: each of its chats' turns reads it. */
const KEEP_MS = 30_000;
const TIMEOUT_MS = 15_000;

const readAll = async (res: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

interface Kept<T> {
  at: number;
  value: Promise<T>;
}

/**
 * Runner-mode machines' accounts (`/runner/claude-accounts`) and readings (`/runner/quota`), read
 * over their links for the automatic account and kept for `KEEP_MS`. A machine whose release
 * serves no readings gives none.
 */
export class MachineAccounts implements MachineAccountSource {
  readonly #api: InternalApi;
  readonly #now: () => number;
  readonly #accounts = new Map<MachineId, Kept<Account[]>>();
  readonly #quota = new Map<MachineId, Kept<AccountQuota[]>>();

  constructor(api: InternalApi, now: () => number = Date.now) {
    this.#api = api;
    this.#now = now;
  }

  async online(): Promise<MachineId[]> {
    const machines = await this.#api.machines();
    return machines.filter((m) => m.mode === 'runner' && m.online).map((m) => m.id);
  }

  accounts(machineId: MachineId): Promise<Account[]> {
    return this.#kept(this.#accounts, machineId, async () => {
      const { status, text } = await this.#get(machineId, '/runner/claude-accounts');
      if (status !== 200) throw new Error(`${machineId} answered ${String(status)} for accounts`);
      return ManagedAccountsResponse.parse(JSON.parse(text)).accounts.map(
        (a): Account => ({
          name: a.name,
          label: a.name,
          identity: a.email,
          signedIn: a.signedIn,
          active: a.active,
        }),
      );
    });
  }

  quota(machineId: MachineId): Promise<AccountQuota[]> {
    return this.#kept(this.#quota, machineId, async () => {
      const { status, text } = await this.#get(machineId, '/runner/quota');
      if (status === 404) return [];
      if (status !== 200) throw new Error(`${machineId} answered ${String(status)} for quota`);
      return QuotaResponse.parse(JSON.parse(text)).quota;
    });
  }

  forget(machineId: MachineId): void {
    this.#accounts.delete(machineId);
    this.#quota.delete(machineId);
  }

  #kept<T>(
    map: Map<MachineId, Kept<T>>,
    machineId: MachineId,
    read: () => Promise<T>,
  ): Promise<T> {
    const now = this.#now();
    const kept = map.get(machineId);
    if (kept && now - kept.at < KEEP_MS) return kept.value;
    const value = read();
    map.set(machineId, { at: now, value });
    // A failed read is not kept.
    value.catch(() => {
      if (map.get(machineId)?.value === value) map.delete(machineId);
    });
    return value;
  }

  async #get(machineId: MachineId, path: string): Promise<{ status: number; text: string }> {
    const res = await this.#api.open(machineId, path, AbortSignal.timeout(TIMEOUT_MS));
    return { status: res.statusCode ?? 500, text: await readAll(res) };
  }
}
