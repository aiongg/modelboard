import type { BackgroundTask } from '@modelboard/shared';

export const DEFAULT_TASK_LABEL = 'Background task';

/**
 * The rows to show: none when the count is zero (a stale list means nothing then), else the list
 * padded with placeholders until it matches the count.
 */
export const backgroundRows = (agent: {
  readonly backgroundJobs: number;
  readonly backgroundTasks: readonly BackgroundTask[];
}): BackgroundTask[] => {
  if (agent.backgroundJobs <= 0) return [];
  const rows = [...agent.backgroundTasks];
  for (let i = rows.length; i < agent.backgroundJobs; i++) {
    rows.push({
      taskId: `pending-${i}`,
      kind: 'other',
      description: '',
      startedAt: '',
      toolUseId: null,
      summary: '',
      lastToolName: null,
      toolUses: 0,
      workflow: null,
    } as BackgroundTask);
  }
  return rows;
};

export const taskLabel = (task: Pick<BackgroundTask, 'description'>): string =>
  task.description.trim() === '' ? DEFAULT_TASK_LABEL : task.description;

/** What the collapsed chip shows: the newest task, and how many others run besides it. */
export const chipSummary = <T extends { description: string; startedAt: string }>(
  rows: readonly T[],
): { task: T; label: string; more: number } | null => {
  // Placeholders have no start time and rank oldest.
  const startOf = (row: T): number => Date.parse(row.startedAt) || -Infinity;
  let newest: T | undefined;
  for (const row of rows) if (!newest || startOf(row) >= startOf(newest)) newest = row;
  return newest ? { task: newest, label: taskLabel(newest), more: rows.length - 1 } : null;
};

/** A sub-agent's progress line: its summary, else "Bash · 12 tool calls"; empty when unknown. */
export const taskProgress = (
  task: Pick<BackgroundTask, 'summary' | 'lastToolName' | 'toolUses'>,
): string => {
  if (task.summary.trim() !== '') return task.summary.trim();
  const calls =
    task.toolUses > 0 ? `${task.toolUses} tool ${task.toolUses === 1 ? 'call' : 'calls'}` : '';
  return [task.lastToolName, calls].filter((part) => part).join(' · ');
};

/** "12s", "4m", "1h 5m"; empty when the start is unknown. */
export const taskElapsed = (startedAt: string, now: number): string => {
  const start = Date.parse(startedAt);
  return Number.isNaN(start) ? '' : durationLabel(now - start);
};

/** "12s", "4m", "1h 5m". */
export const durationLabel = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`;
};
