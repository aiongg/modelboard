import type { AccountName } from './agent.ts';
import type { QuotaReading, QuotaWindow } from './quota.ts';

const WEEK_MS = 7 * 24 * 3600_000;

/** Share of the window in use at `now`: 0 once it has reset. */
const usedNow = (window: QuotaWindow | null, now: number): number =>
  window === null || Date.parse(window.resetsAt) <= now ? 0 : window.usedPercent;

/** The account's 5-hour or weekly use is at or over `fullPercent` at `now`. */
export const quotaFull = (
  reading: QuotaReading | null,
  fullPercent: number,
  now: number,
): boolean =>
  reading !== null &&
  (usedNow(reading.fiveHour, now) >= fullPercent || usedNow(reading.weekly, now) >= fullPercent);

/** When the account's weekly window resets; a week from `now` when none is open. */
export const weeklyResetAt = (reading: QuotaReading | null, now: number): number => {
  const resetsAt =
    reading?.weekly === null || reading === null ? null : Date.parse(reading.weekly.resetsAt);
  return resetsAt === null || resetsAt <= now ? now + WEEK_MS : resetsAt;
};

/** One of this computer's accounts, as `chooseAccount` weighs it. */
export interface AccountCandidate {
  account: AccountName;
  /** Login email; null when unknown, and `chooseAccount` never picks it (nothing tells which login it is). */
  identity: string | null;
  signedIn: boolean;
  reading: QuotaReading | null;
  /** A turn on it stopped at its usage limit, which no newer reading has cleared. */
  limited: boolean;
}

/** The account can take a turn: signed in, not limited, and under `fullPercent` on both windows. */
export const accountUsable = (
  candidate: AccountCandidate,
  fullPercent: number,
  now: number,
): boolean =>
  candidate.signedIn && !candidate.limited && !quotaFull(candidate.reading, fullPercent, now);

/**
 * The account to work on: of the usable ones (`newChatFullPercent`) with a known login, the one
 * whose weekly limit resets soonest, so each account is used up before its week ends. `current`
 * when none is usable (turns wait for a reset) or on a tie.
 */
export const chooseAccount = (
  candidates: readonly AccountCandidate[],
  current: AccountName | null,
  fullPercent: number,
  now: number,
): AccountName | null => {
  let best: { account: AccountName; resetsAt: number } | null = null;
  for (const c of candidates) {
    if (c.identity === null || !accountUsable(c, fullPercent, now)) continue;
    const resetsAt = weeklyResetAt(c.reading, now);
    if (
      best === null ||
      resetsAt < best.resetsAt ||
      (resetsAt === best.resetsAt &&
        (c.account === current || (best.account !== current && c.account < best.account)))
    ) {
      best = { account: c.account, resetsAt };
    }
  }
  return best?.account ?? current;
};
