import { describe, expect, it } from 'vitest';
import { byRecentActivity } from './chats.ts';
import type { Timestamp } from './timestamps.ts';

const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z` as Timestamp;
const chat = (name: string, turnStartedAt: number | null, lastActivityAt: number | null) => ({
  name,
  createdAt: at(1),
  turnStartedAt: turnStartedAt === null ? null : at(turnStartedAt),
  lastActivityAt: lastActivityAt === null ? null : at(lastActivityAt),
});

describe('byRecentActivity', () => {
  it('counts a running turn from its start', () => {
    const chats = [
      chat('new', null, null),
      chat('finished', 9, 10),
      chat('running again', 12, 5),
      chat('first turn', 11, null),
    ];
    expect(byRecentActivity(chats).map((c) => c.name)).toEqual([
      'running again',
      'first turn',
      'finished',
      'new',
    ]);
  });
});
