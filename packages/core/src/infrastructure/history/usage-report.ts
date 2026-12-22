// Usage reports from the index's usage_daily rows: tokens and API-equivalent dollars by day,
// model, account, working directory, subagent type and session. Runs in the index worker, so it
// stays erasable TypeScript with type-only imports from the domain.

import type {
  IndexModelUsage,
  IndexUsageCost,
  IndexUsageReport,
} from '../../domain/transcript-index.ts';
import { costOf, priceOf, PRICES_AS_OF } from './prices.ts';

/** usage_daily summed per day, model, account, cwd, session and subagent type. */
export interface UsageReportRow {
  day: string;
  model: string;
  /** The call's account, else the main conversation's; '' when neither is recorded. */
  acct: string;
  /** The main conversation's working directory. */
  cwd: string | null;
  sid: string | null;
  /** A subagent made the calls (1 or 0, as SQLite gives it). */
  sub: number;
  /** The subagent's type; '' for none. */
  atype: string;
  calls: number | null;
  input: number | null;
  output: number | null;
  cache_read: number | null;
  cache_write_5m: number | null;
  cache_write_1h: number | null;
}

/** Title, turns and span of a session's main conversation. */
export interface SessionFacts {
  title: string;
  turns: number;
  firstTs: string | null;
  lastTs: string | null;
}

export const COSTLY_CONVERSATIONS = 10;

/** Opus, sonnet, haiku…: the model's family, which the daily chart groups by. */
export const familyOf = (model: string | null): string => {
  const m = /(opus|sonnet|haiku|fable|mythos)/.exec(model ?? '');
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- '' is unknown too
  return m?.[1] ?? (model || 'unknown');
};

/** calls summed per UTC hour (YYYY-MM-DDTHH) and model, oldest first. */
export interface UsageHourRow {
  hour: string;
  model: string | null;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export const usageHours = (rows: readonly UsageHourRow[]): IndexUsageReport['hours'] => {
  const hours = new Map<string, IndexUsageReport['hours'][number]>();
  for (const r of rows) {
    let h = hours.get(r.hour);
    if (!h) {
      h = {
        hour: `${r.hour}:00:00.000Z`,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        families: {},
      };
      hours.set(r.hour, h);
    }
    h.tokens.input += r.input;
    h.tokens.output += r.output;
    h.tokens.cacheRead += r.cache_read;
    h.tokens.cacheWrite += r.cache_write;
    const family = familyOf(r.model);
    h.families[family] =
      (h.families[family] ?? 0) + r.input + r.output + r.cache_read + r.cache_write;
  }
  return [...hours.values()];
};

interface Sums {
  calls: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write_5m: number;
  cache_write_1h: number;
  cost: number;
  unpriced: number;
}

const FIELDS = [
  'calls',
  'input',
  'output',
  'cache_read',
  'cache_write_5m',
  'cache_write_1h',
] as const;

const blank = (): Sums => ({
  calls: 0,
  input: 0,
  output: 0,
  cache_read: 0,
  cache_write_5m: 0,
  cache_write_1h: 0,
  cost: 0,
  unpriced: 0,
});

type Tokens = Pick<
  UsageReportRow,
  'input' | 'output' | 'cache_read' | 'cache_write_5m' | 'cache_write_1h'
>;

const tokensOf = (u: Tokens): number =>
  (u.input ?? 0) +
  (u.output ?? 0) +
  (u.cache_read ?? 0) +
  (u.cache_write_5m ?? 0) +
  (u.cache_write_1h ?? 0);

const add = (into: Sums, r: UsageReportRow, cost: number | null): Sums => {
  for (const k of FIELDS) into[k] += r[k] ?? 0;
  if (cost === null) into.unpriced += tokensOf(r);
  else into.cost += cost;
  return into;
};

const view = (u: Sums): IndexUsageCost => ({
  calls: u.calls,
  input: u.input,
  output: u.output,
  cacheRead: u.cache_read,
  cacheWrite5m: u.cache_write_5m,
  cacheWrite1h: u.cache_write_1h,
  tokens: tokensOf(u),
  cost: u.cost,
  unpricedTokens: u.unpriced,
});

const slot = <K>(map: Map<K, Sums>, key: K): Sums => {
  let s = map.get(key);
  if (!s) {
    s = blank();
    map.set(key, s);
  }
  return s;
};

const byTokens = (a: { usage: IndexUsageCost }, b: { usage: IndexUsageCost }): number =>
  b.usage.tokens - a.usage.tokens;

const models = (map: Map<string, Sums>): IndexModelUsage[] =>
  [...map].map(([model, s]) => ({ model, usage: view(s) })).sort(byTokens);

/**
 * The report over `rows`; `facts` gives the title and span of the costliest sessions. Dollars of
 * each row are its model's list price (prices.ts); a model without one counts tokens only.
 */
export const usageReport = (
  rows: readonly UsageReportRow[],
  facts: (sessionIds: readonly string[]) => Map<string, SessionFacts>,
): Omit<IndexUsageReport, 'hours'> => {
  const total = blank();
  const sub = blank();
  const days = new Map<
    string,
    {
      sums: Sums;
      byKind: { input: number; output: number; cacheRead: number; cacheWrite: number };
      families: Record<string, { tokens: number; cost: number }>;
    }
  >();
  const byModel = new Map<string, Sums>();
  const byAccount = new Map<string, Sums>();
  const byCwd = new Map<string | null, Sums>();
  const byType = new Map<string, { sums: Sums; models: Map<string, Sums> }>();
  const sessions = new Map<string, { sums: Sums; cwd: string | null }>();

  for (const r of rows) {
    const cost = costOf(r.model, r);
    add(total, r, cost);
    let d = days.get(r.day);
    if (!d) {
      d = {
        sums: blank(),
        byKind: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        families: {},
      };
      days.set(r.day, d);
    }
    add(d.sums, r, cost);
    const p = priceOf(r.model);
    if (p) {
      d.byKind.input += ((r.input ?? 0) * p.input) / 1e6;
      d.byKind.output += ((r.output ?? 0) * p.output) / 1e6;
      d.byKind.cacheRead += ((r.cache_read ?? 0) * p.cacheRead) / 1e6;
      d.byKind.cacheWrite +=
        ((r.cache_write_5m ?? 0) * p.cacheWrite5m + (r.cache_write_1h ?? 0) * p.cacheWrite1h) / 1e6;
    }
    const fam = familyOf(r.model);
    const f = (d.families[fam] ??= { tokens: 0, cost: 0 });
    f.tokens += tokensOf(r);
    f.cost += cost ?? 0;
    const model = r.model || 'unknown';
    add(slot(byModel, model), r, cost);
    add(slot(byAccount, r.acct), r, cost);
    add(slot(byCwd, r.cwd), r, cost);
    if (r.sub) {
      add(sub, r, cost);
      const type = r.atype || 'unknown';
      let t = byType.get(type);
      if (!t) {
        t = { sums: blank(), models: new Map() };
        byType.set(type, t);
      }
      add(t.sums, r, cost);
      add(slot(t.models, model), r, cost);
    }
    if (r.sid) {
      let s = sessions.get(r.sid);
      if (!s) {
        s = { sums: blank(), cwd: r.cwd };
        sessions.set(r.sid, s);
      }
      add(s.sums, r, cost);
    }
  }

  const costly = [...sessions]
    .map(([id, s]) => ({ id, cwd: s.cwd, usage: view(s.sums) }))
    .sort((a, b) => b.usage.cost - a.usage.cost || b.usage.tokens - a.usage.tokens)
    .slice(0, COSTLY_CONVERSATIONS);
  const known = facts(costly.map((c) => c.id));

  return {
    pricesAsOf: PRICES_AS_OF,
    totals: view(total),
    subagents: view(sub),
    days: [...days]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([day, d]) => ({
        day,
        usage: view(d.sums),
        costByKind: d.byKind,
        families: d.families,
      })),
    models: models(byModel),
    accounts: [...byAccount].map(([uuid, s]) => ({ uuid, usage: view(s) })).sort(byTokens),
    cwds: [...byCwd].map(([cwd, s]) => ({ cwd, usage: view(s) })).sort(byTokens),
    agentTypes: [...byType]
      .map(([type, t]) => ({ type, usage: view(t.sums), models: models(t.models) }))
      .sort(byTokens),
    conversations: costly.map((c) => {
      const f = known.get(c.id);
      return {
        sessionId: c.id,
        cwd: c.cwd,
        title: f?.title ?? '',
        firstTs: f?.firstTs ?? null,
        lastTs: f?.lastTs ?? null,
        turns: f?.turns ?? 0,
        usage: c.usage,
      };
    }),
  };
};
