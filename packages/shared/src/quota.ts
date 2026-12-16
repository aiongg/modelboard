import { z } from 'zod';
import { AccountName } from './agent.ts';
import { Timestamp } from './timestamps.ts';
import type { MachineId } from './ids.ts';

/** One plan limit (the 5-hour or the weekly window) as of a reading. */
export const QuotaWindow = z.object({
  /** Share of the window used at the reading, 0-100. */
  usedPercent: z.number(),
  resetsAt: Timestamp,
  /**
   * Percentage points per hour over the last 30 min (5-hour window) or 24 h (weekly), so it
   * follows the current pace; null while the window's history is too short.
   */
  burnPerHour: z.number().nullable(),
  /** How many minutes `burnPerHour` was measured over. */
  burnMinutes: z.number().nullable(),
  /** When use reaches 100% at that rate; null when use is not rising. */
  runsOutAt: Timestamp.nullable(),
});
export type QuotaWindow = z.infer<typeof QuotaWindow>;

/** An account's plan usage from its latest reading. */
export const QuotaReading = z.object({
  readAt: Timestamp,
  /** Null: no 5-hour window was open at the reading (nothing used). */
  fiveHour: QuotaWindow.nullable(),
  weekly: QuotaWindow.nullable(),
});
export type QuotaReading = z.infer<typeof QuotaReading>;

/**
 * One account on the machine that answers. A plan belongs to the person, so the same account on
 * another machine (where its name may differ) is found by `accountUuid` or `identity`.
 */
export const AccountQuota = z.object({
  /** The account's name on this machine. */
  account: AccountName,
  /** `oauthAccount.accountUuid` in the account's `.claude.json`; null when unknown. */
  accountUuid: z.string().nullable(),
  /** Login email, when known. */
  identity: z.string().nullable(),
  /** Null: this machine has no reading for it. */
  reading: QuotaReading.nullable(),
});
export type AccountQuota = z.infer<typeof AccountQuota>;

/** The readings one instance (`null`: this one) gave for its accounts. */
export interface MachineQuota {
  machine: MachineId | null;
  accounts: readonly AccountQuota[];
}

/** A reading and the instance that took it. */
export interface SharedReading {
  reading: QuotaReading;
  machine: MachineId | null;
}

export const quotaKey = (machine: MachineId | null, account: string): string =>
  `${machine ?? ''}/${account}`;

/**
 * A plan belongs to the person, not the machine: for each account on each instance (by
 * `quotaKey`), the freshest reading of the same account from any instance. Accounts are the same
 * when they share the account UUID or the login email; names may differ between machines.
 */
export const mergeQuota = (all: readonly MachineQuota[]): ReadonlyMap<string, SharedReading> => {
  const entries = all.flatMap(({ machine, accounts }) => accounts.map((q) => ({ machine, q })));
  const parent = entries.map((_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    return r;
  };
  const firstWith = new Map<string, number>();
  entries.forEach(({ q }, i) => {
    const ids = [
      q.accountUuid === null ? null : `uuid:${q.accountUuid}`,
      q.identity === null ? null : `email:${q.identity.toLowerCase()}`,
    ];
    for (const id of ids) {
      if (id === null) continue;
      const first = firstWith.get(id);
      if (first === undefined) firstWith.set(id, i);
      else parent[root(i)] = root(first);
    }
  });
  const freshest = new Map<number, SharedReading>();
  entries.forEach(({ machine, q }, i) => {
    if (q.reading === null) return;
    const r = root(i);
    const best = freshest.get(r);
    if (best === undefined || Date.parse(q.reading.readAt) > Date.parse(best.reading.readAt)) {
      freshest.set(r, { reading: q.reading, machine });
    }
  });
  const merged = new Map<string, SharedReading>();
  entries.forEach(({ machine, q }, i) => {
    const best = freshest.get(root(i));
    if (best) merged.set(quotaKey(machine, q.account), best);
  });
  return merged;
};
