import { describe, expect, it } from 'vitest';
import { costOf, priceOf } from '../src/infrastructure/history/prices.ts';
import { usageReport, type UsageReportRow } from '../src/infrastructure/history/usage-report.ts';

// The cases of muxboard's price and usage checks, which this port must match.

const ONE = { input: 1e6, output: 1e6, cache_read: 1e6, cache_write_5m: 1e6, cache_write_1h: 1e6 };
const dollars = (model: string, u: Parameters<typeof costOf>[1] = ONE) =>
  Number(costOf(model, u)?.toFixed(4));

describe('API-equivalent prices', () => {
  it('prices each token kind per million, the longest prefix winning', () => {
    expect(dollars('claude-opus-4-1-20250805')).toBe(15 + 75 + 1.5 + 18.75 + 30);
    expect(dollars('claude-sonnet-4-5')).toBe(3 + 15 + 0.3 + 3.75 + 6);
    expect(dollars('claude-opus-5-5')).toBe(4 + 20 + 0.2 + 5 + 8);
    expect(dollars('claude-haiku-4-5', { input: 500_000 })).toBe(0.5);
  });

  it('prices Haiku 5.5 by prompt size through its tier row', () => {
    expect(dollars('claude-haiku-5-5')).toBe(0.1 + 0.5 + 0.01 + 0.125 + 0.2);
    expect(dollars('claude-haiku-5-5 (>100k)')).toBe(0.5 + 2.5 + 0.05 + 0.625 + 1);
  });

  it('has no dollars for a model without a row', () => {
    for (const model of [
      'some-other-model',
      'claude-3-5-haiku-20241022',
      'claude-3-7-sonnet',
      'claude-haiku-5',
      '',
    ]) {
      expect(costOf(model, ONE)).toBeNull();
    }
    expect(priceOf(null)).toBeNull();
  });
});

const row = (
  model: string,
  input: number,
  cacheRead: number,
  extra: Partial<UsageReportRow> = {},
) => ({
  day: '2026-12-05',
  model,
  acct: '',
  cwd: '/w',
  sid: '00000000-0000-0000-0000-000000000000',
  sub: 0,
  atype: '',
  calls: 1,
  input,
  output: 0,
  cache_read: cacheRead,
  cache_write_5m: 0,
  cache_write_1h: 0,
  ...extra,
});

describe('usage report', () => {
  it('keeps the Haiku 5.5 tiers apart, prices each and counts unpriced tokens only', () => {
    const r = usageReport(
      [
        row('claude-haiku-5-5', 50000, 40000),
        row('claude-haiku-5-5 (>100k)', 20000, 90000),
        row('claude-3-5-haiku-20241022', 1000, 0),
      ],
      () => new Map(),
    );
    const hk = Object.fromEntries(r.models.map((m) => [m.model, m.usage]));
    expect([
      hk['claude-haiku-5-5']?.input,
      hk['claude-haiku-5-5 (>100k)']?.input,
      hk['claude-haiku-5-5 (>100k)']?.calls,
    ]).toEqual([50000, 20000, 1]);
    const want =
      (50000 * 0.1) / 1e6 + (40000 * 0.01) / 1e6 + (20000 * 0.5) / 1e6 + (90000 * 0.05) / 1e6;
    expect(Number(r.totals.cost.toFixed(6))).toBe(Number(want.toFixed(6)));
    expect(r.totals.unpricedTokens).toBe(1000);
    const day = r.days[0];
    expect(day?.families['haiku']?.tokens).toBe(201000);
    const kinds = day ? Object.values(day.costByKind).reduce((a, b) => a + b, 0) : 0;
    expect(kinds).toBeCloseTo(r.totals.cost, 12);
  });

  it('splits out subagents by type and ranks sessions by dollars', () => {
    const other = '11111111-0000-0000-0000-000000000000';
    const r = usageReport(
      [
        row('claude-opus-5-5', 2000, 0),
        row('claude-haiku-4-5', 1000, 0, { sub: 1, atype: 'Explore' }),
        row('claude-haiku-4-5', 5000, 0, { sid: other, acct: 'u2', cwd: null }),
      ],
      (ids) =>
        new Map(
          ids.map((id) => [id, { title: id.slice(0, 2), turns: 1, firstTs: null, lastTs: null }]),
        ),
    );
    expect(r.subagents.tokens).toBe(1000);
    expect(r.agentTypes.map((t) => [t.type, t.models.map((m) => m.model)])).toEqual([
      ['Explore', ['claude-haiku-4-5']],
    ]);
    // 2000 Opus 5.5 input + 1000 Haiku 4.5 input beat 5000 Haiku 4.5 input on dollars.
    expect(r.conversations.map((c) => c.title)).toEqual(['00', '11']);
    expect(r.accounts.map((a) => [a.uuid, a.usage.tokens])).toEqual([
      ['u2', 5000],
      ['', 3000],
    ]);
    expect(r.cwds.map((c) => c.cwd)).toEqual([null, '/w']);
  });
});
