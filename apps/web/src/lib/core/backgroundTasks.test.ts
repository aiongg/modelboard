import { describe, expect, it } from 'vitest';
import type { BackgroundTask } from '@modelboard/shared';
import { backgroundRows, chipLabel, taskElapsed, taskLabel } from './backgroundTasks.ts';

const task = (taskId: string, description = ''): BackgroundTask =>
  ({
    taskId,
    kind: 'shell',
    description,
    startedAt: '2026-01-01T00:00:00.000Z',
    toolUseId: null,
  }) as BackgroundTask;

describe('backgroundRows', () => {
  it('hides a stale list at zero, pads to the count, and labels empty rows', () => {
    expect(backgroundRows({ backgroundJobs: 0, backgroundTasks: [task('a')] })).toEqual([]);
    const rows = backgroundRows({ backgroundJobs: 3, backgroundTasks: [task('a', 'build')] });
    expect(rows).toHaveLength(3);
    expect(rows[1]?.kind).toBe('other');
    expect(rows[1]?.toolUseId).toBeNull();
    expect(taskLabel(rows[0]!)).toBe('build');
    expect(taskLabel(rows[1]!)).toBe('Background task');
    expect(chipLabel(rows)).toBe('3 running');
    expect(chipLabel([task('a')])).toBe('1 command');
  });

  it('formats elapsed time', () => {
    const t0 = Date.parse('2026-01-01T00:00:00.000Z');
    expect(taskElapsed('2026-01-01T00:00:00.000Z', t0 + 12_000)).toBe('12s');
    expect(taskElapsed('2026-01-01T00:00:00.000Z', t0 + 4 * 60_000)).toBe('4m');
    expect(taskElapsed('2026-01-01T00:00:00.000Z', t0 + 65 * 60_000)).toBe('1h 5m');
  });
});
