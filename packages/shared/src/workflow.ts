import { z } from 'zod';

export const WORKFLOW_AGENT_STATES = ['waiting', 'working', 'done', 'failed'] as const;
export const WorkflowAgentState = z.enum(WORKFLOW_AGENT_STATES);
export type WorkflowAgentState = z.infer<typeof WorkflowAgentState>;

/** One agent of a workflow run, in the order the run started them. */
export const WorkflowAgent = z.object({
  label: z.string(),
  /** Title of its phase; null when the script gave it none. */
  phase: z.string().nullable(),
  state: WorkflowAgentState.catch('working'),
  toolCalls: z.number().int().min(0),
  /** Epoch ms; null while it waits for a slot. */
  startedAt: z.number().nullable(),
  /** How long it ran; null until it ends. */
  durationMs: z.number().nullable(),
  /** The start of its result when done, its error when failed. */
  outcome: z.string().nullable(),
});
export type WorkflowAgent = z.infer<typeof WorkflowAgent>;

/** What a running workflow's agents are doing, for the grid of status boxes. */
export const WorkflowProgress = z.object({
  /** Phase titles from the script, in order; agents of other phases follow them. */
  phases: z.array(z.string()),
  agents: z.array(WorkflowAgent),
  /** Agents the session left out of its report (large runs). */
  omitted: z.number().int().min(0).default(0),
});
export type WorkflowProgress = z.infer<typeof WorkflowProgress>;
