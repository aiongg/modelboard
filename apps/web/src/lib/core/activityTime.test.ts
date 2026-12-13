import { describe, expect, it } from 'vitest';
import { formatActivity } from './activityTime.ts';

describe('formatActivity', () => {
  const now = new Date(2026, 11, 20, 12, 0, 0).getTime();
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('shows now, minutes, hours and days', () => {
    expect(formatActivity(ago(10_000), now)).toBe('now');
    expect(formatActivity(ago(5 * 60_000), now)).toBe('5m');
    expect(formatActivity(ago(3 * 3_600_000), now)).toBe('3h');
    expect(formatActivity(ago(2 * 86_400_000), now)).toBe('2d');
  });

  it('shows the date from a week on', () => {
    expect(formatActivity(new Date(2026, 11, 11, 9).toISOString(), now)).toBe('Dec 11');
  });

  it('treats a future time as now and a bad one as empty', () => {
    expect(formatActivity(ago(-60_000), now)).toBe('now');
    expect(formatActivity('x', now)).toBe('');
  });
});
