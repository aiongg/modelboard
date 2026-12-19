import type { AgentEntry, BackgroundTask, WorkflowProgress } from '@modelboard/shared';
import { toolInputSummary } from './toolSummary.ts';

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

/** A chip row: a running task, or the chat's last finished workflow with how it ended. */
export type ChipRow = BackgroundTask & {
  readonly outcome: 'running' | 'done' | 'failed';
  /** How long a finished workflow ran; null while running or when unknown. */
  readonly durationMs: number | null;
};

const WORKFLOW_TOOL = 'Workflow';

/** From its agents' starts to the last end; null when no agent ran. */
const runDuration = (workflow: WorkflowProgress): number | null => {
  let start = Infinity;
  let end = -Infinity;
  for (const agent of workflow.agents) {
    if (agent.startedAt === null) continue;
    start = Math.min(start, agent.startedAt);
    end = Math.max(end, agent.startedAt + (agent.durationMs ?? 0));
  }
  return end >= start ? end - start : null;
};

/**
 * The running tasks, then the chat's most recent finished workflow: the last top-level Workflow
 * call whose final progress is stored. Other tasks leave when they end. A run that left an agent
 * failed or unfinished, or whose call failed, counts as failed.
 */
export const chipRows = (
  agent: Parameters<typeof backgroundRows>[0],
  entries: readonly AgentEntry[],
): ChipRow[] => {
  const running = backgroundRows(agent);
  const rows: ChipRow[] = running.map((row) => ({ ...row, outcome: 'running', durationMs: null }));
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry?.kind !== 'tool_call' || entry.name !== WORKFLOW_TOOL) continue;
    if (entry.parentToolUseId !== null || entry.workflow === null) continue;
    if (running.some((row) => row.toolUseId === entry.toolUseId)) break;
    const { workflow } = entry;
    const failed =
      entry.result?.isError === true || workflow.agents.some((a) => a.state !== 'done');
    rows.push({
      taskId: `workflow-${entry.toolUseId}`,
      kind: 'other',
      description: toolInputSummary(WORKFLOW_TOOL, entry.input) || WORKFLOW_TOOL,
      startedAt: entry.createdAt,
      toolUseId: entry.toolUseId,
      summary: '',
      lastToolName: null,
      toolUses: 0,
      workflow,
      outcome: failed ? 'failed' : 'done',
      durationMs: runDuration(workflow),
    });
    break;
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
