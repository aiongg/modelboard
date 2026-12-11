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
export const AccountQuota = z.object({
  account: AccountName,
  readAt: Timestamp,
  /** Null: no 5-hour window was open at the reading (nothing used). */
  fiveHour: QuotaWindow.nullable(),
  weekly: QuotaWindow.nullable(),
});
export type AccountQuota = z.infer<typeof AccountQuota>;
