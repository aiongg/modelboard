import { DEFAULT_SETTINGS, type Timestamp } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { coldOffer, describeOffer, isClearCommand } from './pickup.ts';

const now = Date.parse('2026-01-01T12:00:00.000Z');
const endedAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString() as Timestamp;
const chat = (minutesIdle: number, usedTokens: number, status = 'idle' as const) => ({
  status,
  lastActivityAt: endedAgo(minutesIdle),
  context: { usedTokens, maxTokens: 1_000_000 },
});

describe('coldOffer', () => {
  it('offers a pickup only for an idle chat past both limits', () => {
    expect(coldOffer(chat(55, 150_000), DEFAULT_SETTINGS, now)).toEqual({
      reason: 'cold',
      idleMs: 55 * 60_000,
      usedTokens: 150_000,
    });
    expect(coldOffer(chat(54, 400_000), DEFAULT_SETTINGS, now)).toBeNull();
    expect(coldOffer(chat(120, 149_999), DEFAULT_SETTINGS, now)).toBeNull();
    expect(
      coldOffer({ ...chat(120, 400_000), status: 'running' }, DEFAULT_SETTINGS, now),
    ).toBeNull();
    expect(coldOffer({ ...chat(120, 400_000), context: null }, DEFAULT_SETTINGS, now)).toBeNull();
    const limits = { coldAfterMinutes: 5, coldContextTokens: 1_000 };
    expect(coldOffer(chat(6, 2_000), limits, now)).not.toBeNull();
  });

  it('says how long and how large', () => {
    const offer = coldOffer(chat(72, 180_000), DEFAULT_SETTINGS, now);
    expect(offer && describeOffer(offer)).toBe(
      'Idle 1 h 12 min with 180k tokens of context: the next message rereads all of it.',
    );
  });

  it('lets /clear through', () => {
    expect(isClearCommand(' /clear ')).toBe(true);
    expect(isClearCommand('/clear now')).toBe(true);
    expect(isClearCommand('/clearly')).toBe(false);
    expect(isClearCommand('please /clear')).toBe(false);
  });
});
