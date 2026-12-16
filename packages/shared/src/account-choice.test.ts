import { describe, expect, it } from 'vitest';
import { chooseAccount, type AccountCandidate } from './account-choice.ts';
import type { QuotaReading } from './quota.ts';
import { toTimestamp } from './timestamps.ts';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const at = (hours: number) => toTimestamp(new Date(NOW + hours * 3600_000));
const window = (usedPercent: number, resetsInHours: number) => ({
  usedPercent,
  resetsAt: at(resetsInHours),
  burnPerHour: null,
  burnMinutes: null,
  runsOutAt: null,
});
const reading = (
  weekly: [number, number] | null,
  fiveHour: [number, number] | null = null,
): QuotaReading => ({
  readAt: at(0),
  weekly: weekly === null ? null : window(...weekly),
  fiveHour: fiveHour === null ? null : window(...fiveHour),
});
const account = (name: string, r: QuotaReading | null, more: Partial<AccountCandidate> = {}) => ({
  account: name,
  identity: `${name}@example.test`,
  signedIn: true,
  reading: r,
  limited: false,
  ...more,
});

describe('chooseAccount', () => {
  it('picks the usable account whose weekly limit resets soonest', () => {
    const accounts = [
      account('a', reading([40, 100])),
      account('b', reading([10, 20])),
      account('c', reading([90, 50])),
    ];
    expect(chooseAccount(accounts, 'a', 98, NOW)).toBe('b');
  });

  it('skips full, limited and signed-out accounts', () => {
    const accounts = [
      account('a', reading([98, 1])),
      account('b', reading([10, 2], [99, 1])),
      account('c', reading([10, 3]), { limited: true }),
      account('d', reading([10, 4]), { signedIn: false }),
      account('e', reading([97, 5])),
    ];
    expect(chooseAccount(accounts, 'a', 98, NOW)).toBe('e');
  });

  it('never picks an account whose login is unknown', () => {
    const accounts = [
      account('unknown', reading([10, 1]), { identity: null }),
      account('known', reading([10, 50])),
    ];
    expect(chooseAccount(accounts, null, 98, NOW)).toBe('known');
  });

  it('counts a window that has reset as empty', () => {
    expect(chooseAccount([account('a', reading([100, -1]))], null, 98, NOW)).toBe('a');
  });

  it('treats an unopened week as resetting seven days out', () => {
    const accounts = [account('fresh', reading(null)), account('used', reading([50, 7 * 24 - 1]))];
    expect(chooseAccount(accounts, null, 98, NOW)).toBe('used');
    const later = [account('fresh', reading(null)), account('used', reading([50, 7 * 24 + 1]))];
    expect(chooseAccount(later, null, 98, NOW)).toBe('fresh');
  });

  it('keeps the current account when none is usable', () => {
    const accounts = [account('a', reading([100, 5])), account('b', reading([99, 3]))];
    expect(chooseAccount(accounts, 'a', 98, NOW)).toBe('a');
  });
});
