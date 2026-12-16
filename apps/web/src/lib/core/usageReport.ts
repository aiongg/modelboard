import type {
  HistoryCostByKind,
  HistoryProject,
  HistoryUsageCost,
  HistoryUsageDay,
  HistoryUsageParams,
  HistoryUsageResponse,
  MachineId,
} from '@modelboard/shared';

/** The Usage screen's range: a fixed span ending today, everything, or picked dates. */
export const USAGE_RANGES = ['today', '7d', '30d', 'all', 'custom'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

/** What the Usage screen asks, as the user set it. Saved across reloads. */
export interface UsageInput {
  readonly range: UsageRange;
  /** YYYY-MM-DD or '', for the custom range. */
  readonly since: string;
  readonly until: string;
  /** A project key; '' for every project. */
  readonly project: string;
  /** An account name; '' for every account. */
  readonly account: string;
}

export const EMPTY_USAGE_INPUT: UsageInput = {
  range: '30d',
  since: '',
  until: '',
  project: '',
  account: '',
};

const DAY = /^\d{4}-\d\d-\d\d$/;

/** The local calendar date of `date`, YYYY-MM-DD. */
export const localDay = (date: Date = new Date()): string =>
  `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The date `delta` days from `day`. */
export const shiftDay = (day: string, delta: number): string => {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + delta, 12));
};

/** The days the range covers; null ends are open. */
export const usageSpan = (
  input: UsageInput,
  today: string,
): { since: string | null; until: string | null } => {
  switch (input.range) {
    case 'today':
      return { since: today, until: today };
    case '7d':
      return { since: shiftDay(today, -6), until: today };
    case '30d':
      return { since: shiftDay(today, -29), until: today };
    case 'all':
      return { since: null, until: null };
    case 'custom': {
      const a = DAY.test(input.since) ? input.since : null;
      const b = DAY.test(input.until) ? input.until : null;
      return a !== null && b !== null && a > b ? { since: b, until: a } : { since: a, until: b };
    }
  }
};

/** The request for `input`, with `today` the device's local date. */
export const usageParams = (input: UsageInput, today: string): HistoryUsageParams => {
  const { since, until } = usageSpan(input, today);
  return {
    project: input.project === '' ? undefined : input.project,
    account: input.account === '' ? undefined : input.account,
    since: since ?? undefined,
    until: until ?? undefined,
  };
};

/** A machine's usage answer; `machine` null is this instance. */
export interface MachineUsage {
  readonly machine: MachineId | null;
  readonly usage: HistoryUsageResponse;
}

export type UsageConversation = HistoryUsageResponse['conversations'][number] & {
  readonly machine: MachineId | null;
  /** Unique across machines. */
  readonly key: string;
};

export interface MergedUsage {
  readonly totals: HistoryUsageCost;
  readonly subagents: HistoryUsageCost;
  readonly days: readonly HistoryUsageDay[];
  readonly models: readonly { model: string; usage: HistoryUsageCost }[];
  readonly accounts: readonly { name: string; usage: HistoryUsageCost }[];
  readonly projects: readonly { project: HistoryProject | null; usage: HistoryUsageCost }[];
  readonly agentTypes: readonly {
    type: string;
    usage: HistoryUsageCost;
    models: readonly { model: string; usage: HistoryUsageCost }[];
  }[];
  readonly conversations: readonly UsageConversation[];
  /** Each machine's totals, in the order of the answers. */
  readonly machines: readonly { machine: MachineId | null; usage: HistoryUsageCost }[];
  /** The oldest price table among the answers. */
  readonly pricesAsOf: string | null;
}

export const COSTLY_SHOWN = 10;

export const ZERO_USAGE: HistoryUsageCost = {
  calls: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  tokens: 0,
  cost: 0,
  unpricedTokens: 0,
};

export const addUsage = (a: HistoryUsageCost, b: HistoryUsageCost): HistoryUsageCost => ({
  calls: a.calls + b.calls,
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
  cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
  tokens: a.tokens + b.tokens,
  cost: a.cost + b.cost,
  unpricedTokens: a.unpricedTokens + b.unpricedTokens,
});

const addKinds = (a: HistoryCostByKind, b: HistoryCostByKind): HistoryCostByKind => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
});

const byTokens = (a: { usage: HistoryUsageCost }, b: { usage: HistoryUsageCost }): number =>
  b.usage.tokens - a.usage.tokens;

/** Rows of several lists summed by `key`, most tokens first. */
const sumBy = <T extends { usage: HistoryUsageCost }>(
  lists: readonly (readonly T[])[],
  key: (row: T) => string,
  merge: (a: T, b: T) => T = (a, b) => ({ ...a, usage: addUsage(a.usage, b.usage) }),
): T[] => {
  const out = new Map<string, T>();
  for (const list of lists) {
    for (const row of list) {
      const k = key(row);
      const had = out.get(k);
      out.set(k, had === undefined ? row : merge(had, row));
    }
  }
  return [...out.values()].sort(byTokens);
};

/**
 * One report from several machines' answers: every count summed, rows of one model, account,
 * project (by key) or subagent type merged, and the costliest conversations of them all.
 */
export const mergeUsage = (
  answers: readonly MachineUsage[],
  /** What to call an account of a machine: its login email, so one login is one row. */
  accountTitle: (machine: MachineId | null, name: string) => string = (_m, name) => name,
): MergedUsage => {
  const all = answers.map((a) => ({
    ...a.usage,
    accounts: a.usage.accounts.map((acc) => ({ ...acc, name: accountTitle(a.machine, acc.name) })),
  }));
  const days = new Map<string, HistoryUsageDay>();
  for (const usage of all) {
    for (const d of usage.days) {
      const had = days.get(d.day);
      if (had === undefined) {
        days.set(d.day, d);
        continue;
      }
      const families = { ...had.families };
      for (const [name, f] of Object.entries(d.families)) {
        const g = families[name];
        families[name] = g ? { tokens: g.tokens + f.tokens, cost: g.cost + f.cost } : f;
      }
      days.set(d.day, {
        day: d.day,
        usage: addUsage(had.usage, d.usage),
        costByKind: addKinds(had.costByKind, d.costByKind),
        families,
      });
    }
  }
  const sum = (pick: (u: HistoryUsageResponse) => HistoryUsageCost) =>
    all.map(pick).reduce(addUsage, ZERO_USAGE);
  return {
    totals: sum((u) => u.totals),
    subagents: sum((u) => u.subagents),
    days: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
    models: sumBy(
      all.map((u) => u.models),
      (m) => m.model,
    ),
    accounts: sumBy(
      all.map((u) => u.accounts),
      (a) => a.name,
    ),
    projects: sumBy(
      all.map((u) => u.projects),
      (p) => p.project?.key ?? '',
    ),
    agentTypes: sumBy(
      all.map((u) => u.agentTypes),
      (t) => t.type,
      (a, b) => ({
        type: a.type,
        usage: addUsage(a.usage, b.usage),
        models: sumBy([a.models, b.models], (m) => m.model),
      }),
    ),
    conversations: answers
      .flatMap(({ machine, usage }) =>
        usage.conversations.map((c) => ({ ...c, machine, key: `${machine ?? ''}/${c.id}` })),
      )
      .sort((a, b) => b.usage.cost - a.usage.cost || b.usage.tokens - a.usage.tokens)
      .slice(0, COSTLY_SHOWN),
    machines: answers.map(({ machine, usage }) => ({ machine, usage: usage.totals })),
    pricesAsOf: all.map((u) => u.pricesAsOf).sort()[0] ?? null,
  };
};

/** Share of the input side served from cache: reads over everything the model read. */
export const cacheHitRate = (u: HistoryUsageCost): number | null => {
  const read = u.input + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;
  return read > 0 ? u.cacheRead / read : null;
};

export type UsageMeasure = 'cost' | 'tokens';
export type UsageStack = 'kind' | 'model';

export interface UsageBar {
  /** The first day the bar covers. */
  readonly day: string;
  /** The last; the same as `day` unless days are grouped into weeks. */
  readonly last: string;
  /** One value per series, bottom first. */
  readonly parts: readonly number[];
  readonly total: number;
}

export interface UsageChart {
  readonly series: readonly string[];
  readonly bars: readonly UsageBar[];
  /** Each bar is a week. */
  readonly weekly: boolean;
}

/** More days than this are drawn as weeks. */
export const MAX_DAILY_BARS = 62;
/** At most this many series; the rest fold into "other". */
export const MAX_SERIES = 5;

const KIND_SERIES = ['output', 'input', 'cache write', 'cache read'] as const;

const kindParts = (d: HistoryUsageDay, measure: UsageMeasure): number[] =>
  measure === 'cost'
    ? [d.costByKind.output, d.costByKind.input, d.costByKind.cacheWrite, d.costByKind.cacheRead]
    : [
        d.usage.output,
        d.usage.input,
        d.usage.cacheWrite5m + d.usage.cacheWrite1h,
        d.usage.cacheRead,
      ];

/** Model families by their total over the days, largest first; MAX_SERIES at most. */
const familySeries = (days: readonly HistoryUsageDay[], measure: UsageMeasure): string[] => {
  const total = new Map<string, number>();
  for (const d of days) {
    for (const [name, f] of Object.entries(d.families)) {
      total.set(name, (total.get(name) ?? 0) + f[measure]);
    }
  }
  const names = [...total.keys()].sort((a, b) => (total.get(b) ?? 0) - (total.get(a) ?? 0));
  return names.length > MAX_SERIES ? [...names.slice(0, MAX_SERIES - 1), 'other'] : names;
};

/**
 * Bars from `from` to `to` (every day, also those without calls), stacked by token kind or by
 * model family; longer spans than MAX_DAILY_BARS days are grouped into weeks from `to` back.
 */
export const usageChart = (
  days: readonly HistoryUsageDay[],
  from: string,
  to: string,
  measure: UsageMeasure,
  stack: UsageStack,
): UsageChart => {
  const series = stack === 'kind' ? [...KIND_SERIES] : familySeries(days, measure);
  const named = new Set(series);
  const partsOf = (d: HistoryUsageDay): number[] => {
    if (stack === 'kind') return kindParts(d, measure);
    const parts = series.map(() => 0);
    for (const [name, f] of Object.entries(d.families)) {
      const i = named.has(name) ? series.indexOf(name) : series.length - 1;
      parts[i] = (parts[i] ?? 0) + f[measure];
    }
    return parts;
  };
  const byDay = new Map(days.map((d) => [d.day, d]));
  const span: string[] = [];
  for (let d = from; d <= to && span.length < 4000; d = shiftDay(d, 1)) span.push(d);
  const weekly = span.length > MAX_DAILY_BARS;
  const size = weekly ? 7 : 1;
  const bars: UsageBar[] = [];
  // Weeks end on `to`, so the newest bar is a whole week.
  for (let end = span.length; end > 0; end -= size) {
    const group = span.slice(Math.max(0, end - size), end);
    const parts = series.map(() => 0);
    for (const day of group) {
      const d = byDay.get(day);
      if (!d) continue;
      partsOf(d).forEach((v, i) => {
        parts[i] = (parts[i] ?? 0) + v;
      });
    }
    bars.unshift({
      day: group[0] ?? from,
      last: group.at(-1) ?? to,
      parts,
      total: parts.reduce((a, b) => a + b, 0),
    });
  }
  return { series, bars, weekly };
};

/** The days the chart spans: the range asked, an open end filled from the data and today. */
export const chartSpan = (
  span: { since: string | null; until: string | null },
  days: readonly HistoryUsageDay[],
  today: string,
): { from: string; to: string } => {
  const last = days.at(-1)?.day;
  const to = span.until ?? (last !== undefined && last > today ? last : today);
  const from = span.since ?? days[0]?.day ?? to;
  return { from, to };
};

/** $0.42, $4.20, $42, $4,200; a dash for none. */
export const formatDollars = (usd: number | null): string => {
  if (usd === null) return '—';
  if (usd < 10) return `$${usd.toFixed(2)}`;
  return `$${Math.round(usd).toLocaleString('en-US')}`;
};

/** opus-5-5 for claude-opus-5-5-20261101. */
export const shortModel = (model: string): string =>
  model.replace(/^claude-/, '').replace(/-\d{8}$/, '');
