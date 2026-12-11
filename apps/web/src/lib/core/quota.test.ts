import { toTimestamp } from '@modelboard/shared';
import type { Account, AccountQuota, QuotaWindow } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { quotaOf, quotaView, quotaWarning } from './quota.ts';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const at = (minutes: number) => toTimestamp(new Date(NOW + minutes * 60_000));

const limit = (fields: Partial<QuotaWindow>): QuotaWindow => ({
  usedPercent: 50,
  resetsAt: at(120),
  burnPerHour: null,
  burnMinutes: null,
  runsOutAt: null,
  ...fields,
});

const quota = (fields: Partial<AccountQuota>): AccountQuota => ({
  account: 'work',
  readAt: at(-1),
  fiveHour: null,
  weekly: null,
  ...fields,
});

describe('quota', () => {
  it('counts a window that reset since the reading, or none open, as unused', () => {
    const view = quotaView(
      quota({ fiveHour: limit({ usedPercent: 95, resetsAt: at(-5) }), weekly: null }),
      NOW,
    );
    expect(view.fiveHour).toMatchObject({ percent: 0, warn: false });
    expect(view.fiveHour.reset).toMatch(/^reset at /);
    expect(view.weekly).toMatchObject({ percent: 0, reset: 'no window open', warn: false });
    const reset = quota({ fiveHour: limit({ usedPercent: 95, resetsAt: at(-5) }) });
    expect(quotaWarning(reset, NOW)).toBeNull();
  });

  it('warns near the limit or when the burn runs it out before the reset', () => {
    const near = quota({ fiveHour: limit({ usedPercent: 92 }) });
    expect(quotaWarning(near, NOW)).toMatch(/^5h limit at 92%, resets \d\d:\d\d \(in 2h 0m\)$/);

    const burning = quota({
      weekly: limit({
        usedPercent: 60,
        resetsAt: at(3 * 24 * 60),
        burnPerHour: 1.25,
        burnMinutes: 24 * 60,
        runsOutAt: at(32 * 60),
      }),
    });
    const view = quotaView(burning, NOW);
    expect(view.weekly.burn).toBe('~1.3%/h over the last 1d 0h');
    expect(view.weekly.runOut).toMatch(/^runs out \S+ \d\d:\d\d, before the reset$/);
    expect(quotaWarning(burning, NOW)).toMatch(/^weekly limit at 60%, runs out /);

    const later = quota({ weekly: limit({ runsOutAt: at(500) }) });
    expect(quotaWarning(later, NOW)).toBeNull();
  });

  it('shows the age of an old reading', () => {
    const old = quota({ readAt: at(-25), fiveHour: limit({ usedPercent: 90 }) });
    expect(quotaView(old, NOW)).toMatchObject({ stale: true, age: 'read 25 min ago' });
    expect(quotaWarning(old, NOW)).toMatch(/\(read 25 min ago\)$/);
  });

  it('finds the active account’s quota for an agent without one', () => {
    const accounts = [
      { name: 'home', active: false },
      { name: 'work', active: true },
    ] as Account[];
    const list = [quota({ account: 'home' }), quota({})];
    expect(quotaOf(null, accounts, list)?.account).toBe('work');
    expect(quotaOf('home', accounts, list)?.account).toBe('home');
    expect(quotaOf('gone', accounts, list)).toBeNull();
  });
});
