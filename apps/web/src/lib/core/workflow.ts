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

/** Rows the grid stacks its boxes in, so a large run stays narrow. */
export const gridRows = (agents: number): number => (agents > 60 ? 3 : agents > 24 ? 2 : 1);

/** "6 of 9 done · 224 tool calls". */
export const workflowLine = (workflow: WorkflowProgress): string => {
  const { done, total } = workflowCounts(workflow);
  const calls = workflow.agents.reduce((sum, a) => sum + a.toolCalls, 0);
  const parts = [`${done} of ${total} done`];
  if (calls > 0) parts.push(`${calls} tool ${calls === 1 ? 'call' : 'calls'}`);
  return parts.join(' · ');
};

/** The short status beside an agent: "waiting", "failed", or "12 calls · 4m". */
export const agentMeta = (agent: WorkflowAgent, now: number): string => {
  if (agent.state === 'waiting') return 'waiting';
  if (agent.state === 'failed') return 'failed';
  const ms =
    agent.durationMs ?? (agent.startedAt === null ? null : Math.max(0, now - agent.startedAt));
  const parts: string[] = [];
  if (agent.toolCalls > 0)
    parts.push(`${agent.toolCalls} ${agent.toolCalls === 1 ? 'call' : 'calls'}`);
  if (ms !== null) parts.push(durationLabel(ms));
  return parts.join(' · ');
};
