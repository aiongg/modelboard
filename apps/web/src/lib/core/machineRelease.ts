import type { MachineUpdateAttempt, ReleaseVsHub } from '@modelboard/shared';

/**
 * How long a machine's update may still be building: the machine waits this long before it
 * tries the same release again (`retryDelayMs` on the server), as a build takes less.
 */
const UPDATE_BUILDS_MS = 10 * 60_000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14:05" on `now`'s day, "Dec 18 14:05" on another, in local time. */
export const formatWhen = (ms: number, now: number): string => {
  const date = new Date(ms);
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === new Date(now).toDateString()) return clock;
  return `${MONTHS[date.getMonth()] ?? ''} ${String(date.getDate())} ${clock}`;
};

/** "release 22e295d5ecc8 from Dec 18 14:05"; `time` in seconds since the epoch. */
export const releaseText = (release: string, time: number | undefined, now: number): string =>
  time === undefined
    ? `release ${release}`
    : `release ${release} from ${formatWhen(time * 1000, now)}`;

/** The warning for a machine whose release is not the hub's; null when it is. */
export const releaseWarning = (vs: ReleaseVsHub | undefined): string | null => {
  switch (vs) {
    case 'behind':
      return 'Behind the hub';
    case 'ahead':
      return 'Newer than the hub';
    case 'different':
      return 'Different from the hub';
    default:
      return null;
  }
};

/** "Updating to <release> since 14:05", then "Update to <release> failed 14:05, next try 14:15". */
export const updateText = (update: MachineUpdateAttempt, now: number): string => {
  const last = Date.parse(update.lastAttemptAt);
  const next = Date.parse(update.nextAttemptAt);
  if (now < last + UPDATE_BUILDS_MS) {
    return `Updating to ${update.release} since ${formatWhen(last, now)}`;
  }
  const times = update.attempts > 1 ? `${String(update.attempts)} times, last ` : '';
  const retry = next > now ? formatWhen(next, now) : 'soon';
  return `Update to ${update.release} failed ${times}${formatWhen(last, now)}, next try ${retry}`;
};
