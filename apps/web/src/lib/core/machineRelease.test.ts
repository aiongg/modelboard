import { toTimestamp } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { releaseText, updateText } from './machineRelease.ts';

const at = (text: string): number => new Date(text).getTime();

it('tells an update that is still building from one that failed', () => {
  const update = {
    release: 'bbbb',
    attempts: 2,
    lastAttemptAt: toTimestamp(new Date(at('2026-12-18T09:00:00'))),
    nextAttemptAt: toTimestamp(new Date(at('2026-12-18T09:40:00'))),
  };
  expect(updateText(update, at('2026-12-18T09:05:00'))).toBe('Updating to bbbb since 09:00');
  expect(updateText(update, at('2026-12-18T09:20:00'))).toBe(
    'Update to bbbb failed 2 times, last 09:00, next try 09:40',
  );
  expect(updateText(update, at('2026-12-19T08:00:00'))).toBe(
    'Update to bbbb failed 2 times, last Dec 18 09:00, next try soon',
  );
  expect(releaseText('aaaa', at('2026-12-17T23:30:00') / 1000, at('2026-12-18T09:00:00'))).toBe(
    'release aaaa from Dec 17 23:30',
  );
});
