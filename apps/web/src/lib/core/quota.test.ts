import { toTimestamp } from '@modelboard/shared';
import type { AccountQuota, MachineId, QuotaReading, QuotaWindow } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { mergeQuota, quotaKey, quotaView, quotaWarning } from './quota.ts';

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

const quota = (fields: Partial<QuotaReading>): QuotaReading => ({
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

  it('shows each account the freshest reading of the same person on any machine', () => {
    const mac = 'mac' as MachineId;
    const entry = (fields: Partial<AccountQuota>): AccountQuota => ({
      account: 'work',
      accountUuid: null,
      identity: null,
      reading: null,
      ...fields,
    });
    const merged = mergeQuota([
      {
        machine: null,
        accounts: [
          entry({ accountUuid: 'u1', reading: quota({ readAt: at(-30) }) }),
          // Signed out here: no email, but the UUID is still known.
          entry({ account: 'home', accountUuid: 'u2' }),
          entry({ account: 'solo', reading: quota({ readAt: at(-1) }) }),
        ],
      },
      {
        machine: mac,
        accounts: [
          entry({ account: 'job', accountUuid: 'u1', reading: quota({ readAt: at(-2) }) }),
          // Another name, matched by email to the entry with UUID u2 below.
          entry({ account: 'mine', identity: 'Me@x.org', reading: quota({ readAt: at(-5) }) }),
          entry({ account: 'mine2', accountUuid: 'u2', identity: 'me@x.org' }),
          entry({ account: 'solo', reading: quota({ readAt: at(-60) }) }),
        ],
      },
    ]);
    expect(merged.get(quotaKey(null, 'work'))).toEqual({
      machine: mac,
      reading: quota({ readAt: at(-2) }),
    });
    expect(merged.get(quotaKey(mac, 'job'))?.reading.readAt).toBe(at(-2));
    expect(merged.get(quotaKey(null, 'home'))).toEqual({
      machine: mac,
      reading: quota({ readAt: at(-5) }),
    });
    // Same name, but nothing says it is the same account.
    expect(merged.get(quotaKey(null, 'solo'))?.reading.readAt).toBe(at(-1));
    expect(merged.get(quotaKey(mac, 'solo'))?.reading.readAt).toBe(at(-60));
  });
});
