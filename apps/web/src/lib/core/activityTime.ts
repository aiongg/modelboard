import { formatAge } from './usage.ts';

/** Age after which the date shows in place of the age. */
const DATE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "now", "5m", "3h", "2d", then "Dec 11" (local date) from a week on. A time ahead of `now` reads "now". */
export const formatActivity = (at: string, now: number): string => {
  const time = Date.parse(at);
  if (Number.isNaN(time)) return '';
  const age = Math.max(0, now - time);
  if (age < DATE_AFTER_MS) return formatAge(age);
  const date = new Date(time);
  return `${MONTHS[date.getMonth()] ?? ''} ${String(date.getDate())}`;
};
