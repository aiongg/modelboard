import { describe, expect, it } from 'vitest';
import type { BackgroundTask } from '@modelboard/shared';
import {
  backgroundRows,
  chipSummary,
  taskElapsed,
  taskLabel,
  taskProgress,
} from './backgroundTasks.ts';

const task = (taskId: string, description = ''): BackgroundTask =>
  ({
    taskId,
    kind: 'shell',
    description,
    startedAt: '2026-01-01T00:00:00.000Z',
    toolUseId: null,
    summary: '',
    lastToolName: null,
    toolUses: 0,
  }) as BackgroundTask;

describe('backgroundRows', () => {
  it('hides a stale list at zero, pads to the count, and labels empty rows', () => {
    expect(backgroundRows({ backgroundJobs: 0, backgroundTasks: [task('a')] })).toEqual([]);
    const rows = backgroundRows({ backgroundJobs: 3, backgroundTasks: [task('a', 'build')] });
    expect(rows).toHaveLength(3);
    expect(rows[1]?.kind).toBe('other');
    expect(rows[1]?.toolUseId).toBeNull();
    expect(rows.map(taskLabel)).toEqual(['build', 'Background task', 'Background task']);
  });

  it('summarises one task by its description and several by the newest plus a count', () => {
    const one = chipSummary([task('a', 'Run textimport tests')]);
    expect(one).toMatchObject({ label: 'Run textimport tests', more: 0 });
    const rows = [
      { ...task('a', 'old'), startedAt: '2026-01-01T00:00:00.000Z' },
      { ...task('b', 'newest'), startedAt: '2026-01-01T00:10:00.000Z' },
      { ...task('c', 'middle'), startedAt: '2026-01-01T00:05:00.000Z' },
    ];
    expect(chipSummary(rows)).toMatchObject({ label: 'newest', more: 2 });
    // A task without details still names itself.
    expect(chipSummary([task('a')])?.label).toBe('Background task');
    expect(chipSummary([])).toBeNull();
  });

  it('describes a sub-agent by its summary, else by its last tool and call count', () => {
    const base = task('a');
    expect(taskProgress({ ...base, summary: 'Reading the tests' })).toBe('Reading the tests');
    expect(taskProgress({ ...base, lastToolName: 'Bash', toolUses: 12 })).toBe(
      'Bash · 12 tool calls',
    );
    expect(taskProgress({ ...base, lastToolName: 'Read', toolUses: 1 })).toBe('Read · 1 tool call');
    expect(taskProgress(base)).toBe('');
  });

  it('formats elapsed time', () => {
    const t0 = Date.parse('2026-01-01T00:00:00.000Z');
    expect(taskElapsed('2026-01-01T00:00:00.000Z', t0 + 12_000)).toBe('12s');
    expect(taskElapsed('2026-01-01T00:00:00.000Z', t0 + 4 * 60_000)).toBe('4m');
    expect(taskElapsed('2026-01-01T00:00:00.000Z', t0 + 65 * 60_000)).toBe('1h 5m');
  });
});
