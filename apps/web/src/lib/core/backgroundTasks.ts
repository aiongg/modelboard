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
    } as BackgroundTask);
  }
  return rows;
};

export const taskLabel = (task: Pick<BackgroundTask, 'description'>): string =>
  task.description.trim() === '' ? DEFAULT_TASK_LABEL : task.description;

/** "1 subagent", "1 command", "N running". */
export const chipLabel = (rows: readonly Pick<BackgroundTask, 'kind'>[]): string => {
  const [only] = rows;
  if (rows.length !== 1 || !only) return `${rows.length} running`;
  return only.kind === 'agent'
    ? '1 subagent'
    : only.kind === 'shell'
      ? '1 command'
      : only.kind === 'monitor'
        ? '1 monitor'
        : '1 background task';
};

/** "12s", "4m", "1h 5m"; empty when the start is unknown. */
export const taskElapsed = (startedAt: string, now: number): string => {
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return '';
  const s = Math.max(0, Math.floor((now - start) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`;
};
