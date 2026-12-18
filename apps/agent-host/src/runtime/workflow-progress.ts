import type { WorkflowAgent, WorkflowAgentState, WorkflowProgress } from '@modelboard/shared';

/**
 * Reads the CLI's undocumented `workflow_progress` (on `task_progress` and `task_notification`
 * of a `local_workflow` task) into what the grid shows. Each report is the run's whole list:
 * `workflow_phase` entries, then `workflow_agent` entries in start order. Agent states seen:
 * `start` (queued until it has `startedAt`), `progress`, `done`, `error`. Entries of other
 * types are skipped.
 */

/** Longest result or error text kept per agent. */
const MAX_OUTCOME = 160;
const MAX_LABEL = 200;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const agentState = (state: unknown, started: boolean): WorkflowAgentState => {
  if (state === 'done') return 'done';
  if (state === 'error' || state === 'failed') return 'failed';
  return started ? 'working' : 'waiting';
};

/** Agents keyed by the run's 1-based `index`, which tool-call updates refer to. */
export interface ParsedWorkflow {
  readonly progress: WorkflowProgress;
  readonly indexes: readonly number[];
}

/** Null when `raw` is not a list: the event carried no report. */
export const parseWorkflowProgress = (raw: unknown, omitted: unknown): ParsedWorkflow | null => {
  if (!Array.isArray(raw)) return null;
  const phases: string[] = [];
  const agents: WorkflowAgent[] = [];
  const indexes: number[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (entry['type'] === 'workflow_phase') {
      const title = str(entry['title']);
      if (title !== null) phases.push(title);
    } else if (entry['type'] === 'workflow_agent') {
      const startedAt = num(entry['startedAt']);
      const state = agentState(entry['state'], startedAt !== null);
      const outcome = state === 'failed' ? str(entry['error']) : str(entry['resultPreview']);
      agents.push({
        label: clip(str(entry['label']) ?? `agent ${agents.length + 1}`, MAX_LABEL),
        phase: str(entry['phaseTitle']),
        state,
        toolCalls: Math.max(0, Math.round(num(entry['toolCalls']) ?? 0)),
        startedAt,
        durationMs: num(entry['durationMs']),
        outcome: outcome === null ? null : clip(outcome.trim(), MAX_OUTCOME),
      });
      indexes.push(num(entry['index']) ?? agents.length);
    }
  }
  const left = num(omitted);
  return {
    progress: { phases, agents, omitted: left !== null && left > 0 ? Math.round(left) : 0 },
    indexes,
  };
};

/** Applies `workflow_agent_tool_calls` (`{index, toolCalls}[]`), sent between full reports. */
export const withToolCalls = (parsed: ParsedWorkflow, raw: unknown): ParsedWorkflow => {
  if (!Array.isArray(raw)) return parsed;
  const counts = new Map<number, number>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const index = num(item['index']);
    const calls = num(item['toolCalls']);
    if (index !== null && calls !== null) counts.set(index, Math.max(0, Math.round(calls)));
  }
  if (counts.size === 0) return parsed;
  const agents = parsed.progress.agents.map((agent, i) => {
    const calls = counts.get(parsed.indexes[i] ?? -1);
    return calls === undefined ? agent : { ...agent, toolCalls: calls };
  });
  return { ...parsed, progress: { ...parsed.progress, agents } };
};
