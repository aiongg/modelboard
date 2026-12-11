import type { Account, AccountQuota, QuotaWindow } from '@modelboard/shared';

/** A limit used this much warns. */
export const QUOTA_WARN_PERCENT = 90;
/** Readings older than this show their age. */
export const QUOTA_STALE_MS = 10 * 60_000;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "under 1 min", "43 min", "1h 28m", "2d 11h". */
export const formatDuration = (ms: number): string => {
  if (ms < MINUTE) return 'under 1 min';
  if (ms < HOUR) return `${String(Math.floor(ms / MINUTE))} min`;
  if (ms < DAY) {
    return `${String(Math.floor(ms / HOUR))}h ${String(Math.floor((ms % HOUR) / MINUTE))}m`;
  }
  return `${String(Math.floor(ms / DAY))}d ${String(Math.floor((ms % DAY) / HOUR))}h`;
};

/** Local time, with the weekday when it is 20 hours or more away: "14:02", "Sat 14:02". */
export const formatClock = (at: number, now: number): string => {
  const date = new Date(at);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return Math.abs(at - now) >= 20 * HOUR
    ? `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
    : time;
};

/** Whole percent from 10%, one decimal below. */
export const formatQuotaPercent = (p: number): string =>
  `${String(p >= 10 ? Math.round(p) : Math.round(p * 10) / 10)}%`;

export interface QuotaWindowView {
  name: '5h' | 'Weekly';
  /** Use now: 0 when no window is open or it has reset since the reading. */
  percent: number;
  /** "resets 19:30 (in 1h 28m)", "reset at 14:00", "no window open". */
  reset: string;
  /** "~18%/h over the last 43 min"; null while the history is too short. */
  burn: string | null;
  /** "runs out 19:41, before the reset"; null unless it would. */
  runOut: string | null;
  /** At or above `QUOTA_WARN_PERCENT`, or running out before the reset. */
  warn: boolean;
}

const windowView = (
  name: QuotaWindowView['name'],
  w: QuotaWindow | null,
  now: number,
): QuotaWindowView => {
  if (w === null) {
    return { name, percent: 0, reset: 'no window open', burn: null, runOut: null, warn: false };
  }
  const resetsAt = Date.parse(w.resetsAt);
  // A reading from before the reset says nothing about use since.
  if (resetsAt <= now) {
    return {
      name,
      percent: 0,
      reset: `reset at ${formatClock(resetsAt, now)}`,
      burn: null,
      runOut: null,
      warn: false,
    };
  }
  const runsOutAt = w.runsOutAt === null ? null : Date.parse(w.runsOutAt);
  const runsOut = runsOutAt !== null && runsOutAt < resetsAt;
  return {
    name,
    percent: w.usedPercent,
    reset: `resets ${formatClock(resetsAt, now)} (in ${formatDuration(resetsAt - now)})`,
    burn:
      w.burnPerHour === null || w.burnMinutes === null
        ? null
        : `~${formatQuotaPercent(w.burnPerHour)}/h over the last ${formatDuration(w.burnMinutes * MINUTE)}`,
    runOut: runsOut ? `runs out ${formatClock(runsOutAt, now)}, before the reset` : null,
    warn: w.usedPercent >= QUOTA_WARN_PERCENT || runsOut,
  };
};

export interface QuotaView {
  fiveHour: QuotaWindowView;
  weekly: QuotaWindowView;
  /** "read 2 min ago". */
  age: string;
  /** Old enough that the numbers may have moved: show the age next to them. */
  stale: boolean;
  warn: boolean;
}

export const quotaView = (q: AccountQuota, now: number): QuotaView => {
  const fiveHour = windowView('5h', q.fiveHour, now);
  const weekly = windowView('Weekly', q.weekly, now);
  const age = Math.max(0, now - Date.parse(q.readAt));
  return {
    fiveHour,
    weekly,
    age: age < MINUTE ? 'read just now' : `read ${formatDuration(age)} ago`,
    stale: age >= QUOTA_STALE_MS,
    warn: fiveHour.warn || weekly.warn,
  };
};

/**
 * One line on the limits an account is near, for starting new work on it: "5h limit at 92%,
 * resets 19:30 (in 1h 28m)". Null when neither warns.
 */
export const quotaWarning = (q: AccountQuota, now: number): string | null => {
  const view = quotaView(q, now);
  const parts = [view.fiveHour, view.weekly]
    .filter((w) => w.warn)
    .map(
      (w) =>
        `${w.name === '5h' ? '5h' : 'weekly'} limit at ${formatQuotaPercent(w.percent)}, ${w.runOut ?? w.reset}`,
    );
  if (parts.length === 0) return null;
  return `${parts.join('; ')}${view.stale ? ` (${view.age})` : ''}`;
};

/** The quota of the account an agent uses; `null` is whichever account is active. */
export const quotaOf = (
  account: string | null,
  accounts: readonly Account[],
  quota: readonly AccountQuota[],
): AccountQuota | null => {
  const name = account ?? accounts.find((a) => a.active)?.name;
  return quota.find((q) => q.account === name) ?? null;
};
