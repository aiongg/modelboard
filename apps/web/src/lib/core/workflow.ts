import type { WorkflowAgent, WorkflowProgress } from '@modelboard/shared';
import { durationLabel } from './backgroundTasks.ts';

/** Agents of one phase, in start order; `title` is null for agents without a phase. */
export interface WorkflowGroup {
  readonly title: string | null;
  readonly agents: readonly WorkflowAgent[];
}

/** Groups agents by phase: the script's phases in order, then any others as they appear. */
export const workflowGroups = (workflow: WorkflowProgress): WorkflowGroup[] => {
  const byPhase = new Map<string | null, WorkflowAgent[]>(
    workflow.phases.map((title) => [title, []]),
  );
  for (const agent of workflow.agents) {
    const list = byPhase.get(agent.phase);
    if (list) list.push(agent);
    else byPhase.set(agent.phase, [agent]);
  }
  return [...byPhase]
    .filter(([, agents]) => agents.length > 0)
    .map(([title, agents]) => ({ title, agents }));
};

/** Agents done, of all the run reported (including those it left out of the list). */
export const workflowCounts = (workflow: WorkflowProgress): { done: number; total: number } => ({
  done: workflow.agents.filter((a) => a.state === 'done').length,
  total: workflow.agents.length + workflow.omitted,
});

/** Rows the grid stacks its boxes in when it has all the width it wants. */
export const gridRows = (agents: number): number => (agents > 60 ? 3 : agents > 24 ? 2 : 1);

/** Pixel sizes of the workflow grid; the component's CSS uses the same numbers. */
export const GRID = {
  box: 8,
  smallBox: 6,
  gap: 2,
  phaseGap: 5,
  /** The tallest the grid gets: six rows of full-size boxes. */
  maxHeight: 6 * 8 + 5 * 2,
} as const;

export interface GridLayout {
  readonly rows: number;
  /** Box size in px. */
  readonly box: number;
  /** Boxes drawn per phase, in the order given; the rest are cut. */
  readonly shown: readonly number[];
  /** Boxes cut, counted in a "+N" after the grid. */
  readonly hidden: number;
}

const rowsFitting = (box: number): number =>
  Math.floor((GRID.maxHeight + GRID.gap) / (box + GRID.gap));

/** Width in px of phases of `sizes` boxes laid out in `rows` rows of `box` px boxes. */
export const gridWidth = (sizes: readonly number[], rows: number, box: number): number => {
  const phases = sizes.filter((n) => n > 0);
  if (phases.length === 0) return 0;
  const columns = phases.reduce((sum, n) => sum + Math.ceil(n / rows), 0);
  return (
    columns * (box + GRID.gap) - GRID.gap * phases.length + GRID.phaseGap * (phases.length - 1)
  );
};

/**
 * Lays out phases of `sizes` boxes in `width` px: the fewest rows that fit, up to six; then
 * smaller boxes; then as many boxes as fit, in order, cutting the rest. A null `width` (not
 * measured yet) gives the layout the grid wants with no limit.
 */
export const gridLayout = (sizes: readonly number[], width: number | null): GridLayout => {
  const total = sizes.reduce((sum, n) => sum + n, 0);
  const all = { shown: sizes, hidden: 0 };
  const ideal = gridRows(total);
  if (width === null) return { rows: ideal, box: GRID.box, ...all };
  for (const box of [GRID.box, GRID.smallBox]) {
    for (let rows = ideal; rows <= rowsFitting(box); rows++) {
      if (gridWidth(sizes, rows, box) <= width) return { rows, box, ...all };
    }
  }
  const box = GRID.smallBox;
  const rows = rowsFitting(box);
  let left = width + GRID.phaseGap;
  const shown = sizes.map((n) => {
    if (n === 0 || left <= 0) return 0;
    left -= GRID.phaseGap;
    const columns = Math.min(Math.ceil(n / rows), Math.floor((left + GRID.gap) / (box + GRID.gap)));
    if (columns <= 0) {
      left = 0;
      return 0;
    }
    left -= columns * (box + GRID.gap) - GRID.gap;
    const count = Math.min(n, columns * rows);
    if (count < n) left = 0;
    return count;
  });
  return { rows, box, shown, hidden: total - shown.reduce((sum, n) => sum + n, 0) };
};

/** "6 of 9 done · 224 tool calls". */
export const workflowLine = (workflow: WorkflowProgress): string => {
  const { done, total } = workflowCounts(workflow);
  const calls = workflow.agents.reduce((sum, a) => sum + a.toolCalls, 0);
  const parts = [`${done} of ${total} done`];
  if (calls > 0) parts.push(`${calls} tool ${calls === 1 ? 'call' : 'calls'}`);
  return parts.join(' · ');
};

/** Calls an agent made, "12 calls"; empty before its first. */
export const agentCalls = (agent: WorkflowAgent): string =>
  agent.toolCalls > 0 ? `${agent.toolCalls} ${agent.toolCalls === 1 ? 'call' : 'calls'}` : '';

/** The status beside an agent: "waiting", "failed", or how long it ran, "4m". */
export const agentTime = (agent: WorkflowAgent, now: number): string => {
  if (agent.state === 'waiting') return 'waiting';
  if (agent.state === 'failed') return 'failed';
  const ms =
    agent.durationMs ?? (agent.startedAt === null ? null : Math.max(0, now - agent.startedAt));
  return ms === null ? '' : durationLabel(ms);
};

/**
 * Labels without the prefix every one of them shares when it ends in ':'
 * ("extract:b000a" → "b000a"). Labels stay whole when one is nothing but the prefix.
 */
export const shortLabels = (labels: readonly string[]): string[] => {
  const common = labels.reduce<string | null>((prefix, label) => {
    if (prefix === null) return label;
    let i = 0;
    while (i < prefix.length && i < label.length && prefix[i] === label[i]) i++;
    return prefix.slice(0, i);
  }, null);
  const cut = common === null ? 0 : common.lastIndexOf(':') + 1;
  if (cut === 0 || labels.some((label) => label.length === cut)) return [...labels];
  return labels.map((label) => label.slice(cut));
};

/** A phase starts unfolded while an agent in it works, or when one failed. */
export const phaseStartsOpen = (agents: readonly WorkflowAgent[]): boolean =>
  agents.some((a) => a.state === 'working' || a.state === 'failed');
