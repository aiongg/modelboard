import { describe, expect, it } from 'vitest';
import type { AgentEntry, BackgroundTask, WorkflowProgress } from '@modelboard/shared';
import {
  backgroundRows,
  chipRows,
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

const progress = (states: readonly ('done' | 'failed')[]): WorkflowProgress => ({
  phases: [],
  agents: states.map((state, i) => ({
    label: `a${i}`,
    phase: null,
    state,
    toolCalls: 1,
    startedAt: 1_000,
    durationMs: 60_000 * (i + 1),
    outcome: null,
  })),
  omitted: 0,
});

const call = (
  seq: number,
  name: string,
  toolUseId: string,
  workflow: WorkflowProgress | null,
): AgentEntry =>
  ({
    kind: 'tool_call',
    id: `e${seq}`,
    agentId: 'agent',
    seq,
    createdAt: '2026-01-01T00:00:00.000Z',
    toolUseId,
    name,
    input: { script: `export const meta = { name: '${toolUseId}-run' }` },
    parentToolUseId: null,
    result: { text: 'started', isError: false },
    subagent: null,
    workflow,
  }) as AgentEntry;

describe('chipRows', () => {
  it('lists running tasks, then only the newest finished workflow; other tasks leave', () => {
    const entries = [
      call(1, 'Workflow', 'old', progress(['done'])),
      call(2, 'Bash', 'sh', null),
      call(3, 'Workflow', 'new', progress(['done', 'failed'])),
    ];
    // A finished shell task is gone from the agent's list; the newest workflow stays.
    const rows = chipRows({ backgroundJobs: 1, backgroundTasks: [task('t', 'build')] }, entries);
    expect(rows.map((r) => [r.description, r.outcome])).toEqual([
      ['build', 'running'],
      ['new-run', 'failed'],
    ]);
    expect(rows[1]).toMatchObject({ toolUseId: 'new', durationMs: 120_000 });

    const idle = chipRows({ backgroundJobs: 0, backgroundTasks: [task('t')] }, entries.slice(0, 2));
    expect(idle.map((r) => [r.description, r.outcome])).toEqual([['old-run', 'done']]);

    // A workflow still running shows only as its running row.
    const live = { ...task('w', 'live'), toolUseId: 'new' };
    expect(chipRows({ backgroundJobs: 1, backgroundTasks: [live] }, entries)).toHaveLength(1);
  });
});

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
