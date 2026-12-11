import type { AccountQuota, MachineId, QuotaReading, QuotaWindow } from '@modelboard/shared';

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

export const quotaView = (q: QuotaReading, now: number): QuotaView => {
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
export const quotaWarning = (q: QuotaReading, now: number): string | null => {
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
