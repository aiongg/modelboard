import type {
  HistoryUsageCost,
  HistoryUsageDay,
  HistoryUsageResponse,
  MachineId,
} from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_USAGE_INPUT,
  mergeUsage,
  usageChart,
  usageParams,
  ZERO_USAGE,
} from './usageReport.ts';

const use = (tokens: number, cost: number): HistoryUsageCost => ({
  ...ZERO_USAGE,
  calls: 1,
  output: tokens,
  tokens,
  cost,
});

const day = (date: string, tokens: number, cost: number, family = 'opus'): HistoryUsageDay => ({
  day: date,
  usage: use(tokens, cost),
  costByKind: { input: 0, output: cost, cacheRead: 0, cacheWrite: 0 },
  families: { [family]: { tokens, cost } },
});

const answer = (
  days: HistoryUsageDay[],
  extra: Partial<HistoryUsageResponse> = {},
): HistoryUsageResponse => {
  const totals = days.reduce(
    (a, d) => ({ ...a, tokens: a.tokens + d.usage.tokens, cost: a.cost + d.usage.cost }),
    ZERO_USAGE,
  );
  return {
    indexedAt: null,
    pricesAsOf: '2026-12-07',
    totals,
    subagents: ZERO_USAGE,
    days,
    hours: [],
    models: [{ model: 'claude-opus-5-5', usage: totals }],
    accounts: [{ name: 'main', usage: totals }],
    projects: [{ project: { key: '~/repo', name: 'repo', folder: 'repo' }, usage: totals }],
    agentTypes: [],
    conversations: [],
    ...extra,
  };
};

const conv = (id: string, cost: number) => ({
  id,
  title: id,
  project: null,
  start: null,
  end: null,
  turns: 1,
  usage: use(10, cost),
});

describe('usage across machines', () => {
  it('sums totals, days and rows of the same key, and keeps each machine apart', () => {
    const laptop = 'laptop' as MachineId;
    const merged = mergeUsage([
      {
        machine: null,
        usage: answer([day('2026-12-01', 100, 1), day('2026-12-02', 50, 0.5)], {
          conversations: [conv('a', 1)],
        }),
      },
      {
        machine: laptop,
        usage: answer([day('2026-12-02', 30, 3, 'sonnet')], {
          pricesAsOf: '2026-11-01',
          conversations: [conv('a', 3)],
        }),
      },
    ]);
    expect(merged.totals).toMatchObject({ tokens: 180, cost: 4.5 });
    expect(merged.days.map((d) => [d.day, d.usage.tokens, d.families])).toEqual([
      ['2026-12-01', 100, { opus: { tokens: 100, cost: 1 } }],
      ['2026-12-02', 80, { opus: { tokens: 50, cost: 0.5 }, sonnet: { tokens: 30, cost: 3 } }],
    ]);
    expect(merged.models).toHaveLength(1);
    expect(merged.models[0]?.usage.tokens).toBe(180);
    expect(merged.projects.map((p) => [p.project?.key, p.usage.cost])).toEqual([['~/repo', 4.5]]);
    // The same id on two machines is two conversations, costliest first.
    expect(merged.conversations.map((c) => c.key)).toEqual(['laptop/a', '/a']);
    expect(merged.machines.map((m) => [m.machine, m.usage.tokens])).toEqual([
      [null, 150],
      [laptop, 30],
    ]);
    expect(merged.pricesAsOf).toBe('2026-11-01');
  });
});

describe('usage chart', () => {
  it('fills days without calls and groups long spans into weeks ending on the last day', () => {
    const days = [day('2026-12-01', 10, 1), day('2026-12-03', 20, 2)];
    const daily = usageChart(days, '2026-11-30', '2026-12-03', 'cost', 'kind');
    expect(daily.bars.map((b) => [b.day, b.total])).toEqual([
      ['2026-11-30', 0],
      ['2026-12-01', 1],
      ['2026-12-02', 0],
      ['2026-12-03', 2],
    ]);
    expect(daily.series).toEqual(['output', 'input', 'cache write', 'cache read']);

    const weekly = usageChart(days, '2026-09-01', '2026-12-03', 'tokens', 'model');
    expect(weekly.weekly).toBe(true);
    expect(weekly.bars.at(-1)).toMatchObject({ day: '2026-11-27', last: '2026-12-03', total: 30 });
    expect(weekly.series).toEqual(['opus']);
  });

  it('asks for the span of the range picked', () => {
    expect(usageParams({ ...EMPTY_USAGE_INPUT, range: '7d' }, '2026-12-03')).toEqual({
      project: undefined,
      account: undefined,
      since: '2026-11-27',
      until: '2026-12-03',
    });
    expect(
      usageParams(
        { ...EMPTY_USAGE_INPUT, range: 'custom', since: '2026-12-05', until: '2026-12-01' },
        '2026-12-03',
      ),
    ).toMatchObject({ since: '2026-12-01', until: '2026-12-05' });
  });
});
