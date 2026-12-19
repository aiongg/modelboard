import { describe, expect, it } from 'vitest';
import { IDLE_PIN_MS, splitIdlePins, type PinActivity } from './idlePins.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

interface Pin extends PinActivity {
  readonly name: string;
  readonly pinnedAt: string | null;
}

describe('splitIdlePins', () => {
  it('folds pins whose item and pin have both been quiet for 72 hours', () => {
    const pins: Pin[] = [
      {
        name: 'fresh pin, old task',
        activityAt: ago(30 * DAY),
        pinnedAt: ago(DAY),
        status: 'reported',
      },
      { name: 'old pin', activityAt: ago(5 * DAY), pinnedAt: ago(10 * DAY), status: 'reported' },
      {
        name: 'old pin, recent work',
        activityAt: ago(DAY),
        pinnedAt: ago(9 * DAY),
        status: 'reported',
      },
      { name: 'needs you', activityAt: ago(9 * DAY), pinnedAt: ago(9 * DAY), status: 'asks_you' },
      { name: 'failed', activityAt: ago(9 * DAY), pinnedAt: ago(9 * DAY), status: 'stalled' },
      { name: 'working', activityAt: ago(9 * DAY), pinnedAt: ago(9 * DAY), status: 'working' },
      { name: 'at 72h', activityAt: ago(IDLE_PIN_MS), pinnedAt: ago(IDLE_PIN_MS), status: 'todo' },
      {
        name: 'just under',
        activityAt: ago(IDLE_PIN_MS - 1),
        pinnedAt: ago(9 * DAY),
        status: 'todo',
      },
      { name: 'pin time unknown', activityAt: ago(4 * DAY), pinnedAt: null, status: 'reported' },
    ];
    const { active, idle } = splitIdlePins(pins, (p) => p.pinnedAt, NOW);
    expect(active.map((p) => p.name)).toEqual([
      'fresh pin, old task',
      'old pin, recent work',
      'needs you',
      'failed',
      'working',
      'just under',
    ]);
    expect(idle.map((p) => p.name)).toEqual(['old pin', 'at 72h', 'pin time unknown']);
  });
});
