import { describe, expect, it } from 'vitest';
import { contextTone } from './usage.ts';

describe('contextTone', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const idle = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  it('rates the next message by idle time and context size', () => {
    expect(contextTone(idle(10), 100_000, now)).toBe('success');
    expect(contextTone(idle(10), 299_999, now)).toBe('success');
    expect(contextTone(idle(10), 300_000, now)).toBe('warning');
    expect(contextTone(idle(54), 200_000, now)).toBe('success');
    expect(contextTone(idle(55), 149_999, now)).toBe('warning');
    expect(contextTone(idle(55), 150_000, now)).toBe('danger');
    expect(contextTone(idle(600), 400_000, now)).toBe('danger');
  });

  it('stays neutral until activity and context are known', () => {
    expect(contextTone(null, 100_000, now)).toBe('neutral');
    expect(contextTone(idle(10), null, now)).toBe('neutral');
  });
});
