/** Formatting for the agent activity badge: token counts, elapsed time, cost, cache state. */

/** Prompt-cache lifetime: after this long without activity the next turn rebuilds the cache. */
export const CACHE_TTL_MS = 60 * 60 * 1000;

/** 950, 12k, 250k, 1.2M: lowercase k, one decimal only below ten. */
export const formatTokens = (n: number): string => {
  const scaled = (value: number, unit: string) =>
    `${value < 10 ? (Math.round(value * 10) / 10).toString() : Math.round(value).toString()}${unit}`;
  if (n < 1000) return String(n);
  if (n < 999_500) return scaled(n / 1000, 'k');
  return scaled(n / 1_000_000, 'M');
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "10 min ago", "3 h ago", "2 d ago"; `short`: "now", "10m", "3h", "2d". */
export const formatElapsed = (ms: number, short = false): string => {
  const [value, unit] =
    ms < MINUTE
      ? [0, '']
      : ms < HOUR
        ? [Math.floor(ms / MINUTE), short ? 'm' : ' min']
        : ms < DAY
          ? [Math.floor(ms / HOUR), short ? 'h' : ' h']
          : [Math.floor(ms / DAY), short ? 'd' : ' d'];
  if (unit === '') return short ? 'now' : 'just now';
  return short ? `${value}${unit}` : `${value}${unit} ago`;
};

export const isCacheExpired = (lastActivityAt: string | null, now: number): boolean =>
  lastActivityAt !== null && now - Date.parse(lastActivityAt) > CACHE_TTL_MS;

/** US dollars: two decimals from $1, up to four below it so small turns still show. */
export const formatCost = (usd: number): string =>
  `$${usd.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: usd >= 1 ? 2 : 4,
  })}`;

export const formatPercent = (part: number, whole: number): string =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
