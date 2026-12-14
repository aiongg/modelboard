import { newTaskId, type TaskCatchup, type Timestamp } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { CATCHUP_AWAY_MS, catchupDueOnReturn, catchupShape } from './catchup.ts';

const catchup = (text: string): TaskCatchup => ({
  taskId: newTaskId(),
  text,
  updatedAt: null,
  updatedBy: null,
  refreshStartedAt: null,
  refreshError: null,
});

it('hides the section with no text and no chats, shows the header with chats, the text with text', () => {
  expect(catchupShape(null, 0)).toBe('hidden');
  expect(catchupShape(catchup(''), 0)).toBe('hidden');
  expect(catchupShape(null, 1)).toBe('header');
  expect(catchupShape(catchup(''), 2)).toBe('header');
  expect(catchupShape(catchup('Done: MD-1'), 0)).toBe('text');
  expect(catchupShape(catchup('Done: MD-1'), 1)).toBe('text');
});

it('refreshes on return only after more than 30 minutes away with activity since the text', () => {
  const now = Date.parse('2026-12-14T12:00:00.000Z');
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString() as Timestamp;
  const written: TaskCatchup = { ...catchup('Needs you: MD-1'), updatedAt: at(120) };
  const due = (seenAt: Timestamp | null, activityAt: Timestamp | null, c: TaskCatchup = written) =>
    catchupDueOnReturn({ seenAt, activityAt, catchup: c, now });

  expect(CATCHUP_AWAY_MS).toBe(30 * 60_000);
  // Away more than 30 minutes, and a turn ended after the text was written.
  expect(due(at(31), at(60))).toBe(true);
  expect(due(null, at(60))).toBe(true);
  // Back sooner: the text stays.
  expect(due(at(29), at(60))).toBe(false);
  // Away, but nothing happened since the text was written.
  expect(due(at(90), at(150))).toBe(false);
  expect(due(at(90), null)).toBe(false);
  // No text yet: any activity counts.
  expect(due(at(90), at(150), catchup(''))).toBe(true);
});
