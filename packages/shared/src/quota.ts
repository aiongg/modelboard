import { z } from 'zod';
import { AccountName } from './agent.ts';
import { Timestamp } from './timestamps.ts';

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
