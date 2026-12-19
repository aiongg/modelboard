import { z } from 'zod';
import { Agent } from './agent.ts';
import type { ProjectId } from './ids.ts';
import { AgentId } from './ids.ts';
import { MachineUpdateAttempt, RewindAgentInput } from './api.ts';
import { Project } from './project.ts';
import { WorkerHello } from './worker.ts';

/**
 * What the hub's agent host asks of a machine in runner mode. The host calls
 * `/api/runner/host<path>` on the machine over its link; the machine's API passes it on to its
 * own agent host, which serves `<path>`.
 */
export const runnerHostPaths = {
  /** Where the machine's API passes requests to its host (`/api` + this + the host path). */
  mount: () => '/runner/host',
  /** GET: the live workers, as RunnerWorkersResponse. */
  workers: () => '/runner/workers',
  /** POST RunnerLaunchInput: writes the rows, starts the worker if need be; answers its hello. */
  worker: (agentId: AgentId) => `/runner/workers/${agentId}`,
  /** Any method: `/runner/workers/<id>/relay<workerPath>` is `<workerPath>` on the worker's socket. */
  relay: (agentId: AgentId, workerPath: string) => `/runner/workers/${agentId}/relay${workerPath}`,
  /** POST RunnerLaunchInput: writes the rows, then puts the fork's conversation in place. */
  fork: (agentId: AgentId) => `/runner/agents/${agentId}/fork`,
  /** POST RunnerRewindInput: writes the rows, then rewinds the chat; answers RewindAgentResponse. */
  rewind: (agentId: AgentId) => `/runner/agents/${agentId}/rewind`,
} as const;

/** The hub's rows for the agent and its project, which the machine's workers read. */
export const RunnerLaunchInput = z.object({ agent: Agent, project: Project });
export type RunnerLaunchInput = z.infer<typeof RunnerLaunchInput>;

export const RunnerRewindInput = z.object({ rows: RunnerLaunchInput, rewind: RewindAgentInput });
export type RunnerRewindInput = z.infer<typeof RunnerRewindInput>;

export const RunnerWorkersResponse = z.object({
  workers: z.array(z.object({ agentId: AgentId, hello: WorkerHello })),
});
export type RunnerWorkersResponse = z.infer<typeof RunnerWorkersResponse>;

/** The answer to a launch. */
export const RunnerLaunchResponse = z.object({ hello: WorkerHello });
export type RunnerLaunchResponse = z.infer<typeof RunnerLaunchResponse>;

/**
 * The config push: the hub's API writes its rows of a machine's project and agents on the
 * machine, which only writes the config columns (`PUT`, body as below, answered 204).
 */
export const runnerApiPaths = {
  /** PUT RunnerLaunchInput: the agent's config columns, and its project. */
  agentConfig: (id: AgentId) => `/api/runner/agents/${id}/config`,
  /** PUT RunnerProjectInput. */
  projectConfig: (id: ProjectId) => `/api/runner/projects/${id}`,
  /** GET RunnerExportPreview. */
  exportPreview: '/api/runner/export/preview',
  /** GET: ndjson, a header line then one line per row (`parseSnapshot` in core reads it). */
  export: '/api/runner/export',
  /** GET RunnerModeStatus. */
  mode: '/api/runner/mode',
  /** GET RunnerUpdateStatus; 404 on machines of earlier releases. */
  update: '/api/runner/update',
  /**
   * POST RunnerSwitchInput: the machine sets up the mode, answers 202, then restarts its agent
   * host and API, which start in that mode. 409 when it cannot restart itself.
   */
  switch: '/api/runner/switch',
} as const;

/** How a machine runs, and why it could not switch, if it could not. */
export const RunnerModeStatus = z.object({
  mode: z.enum(['instance', 'runner']),
  /** Why this machine cannot switch modes (not on SQLite, or cannot restart itself); else null. */
  refusal: z.string().nullable(),
});
export type RunnerModeStatus = z.infer<typeof RunnerModeStatus>;

export const RunnerSwitchInput = z.object({ mode: z.enum(['instance', 'runner']) });
export type RunnerSwitchInput = z.infer<typeof RunnerSwitchInput>;

export const RunnerProjectInput = z.object({ project: Project });
export type RunnerProjectInput = z.infer<typeof RunnerProjectInput>;

export { RunnerExportPreview } from './machine-mode.ts';

/** The update the machine started to a release it does not run yet, or null. */
export const RunnerUpdateStatus = z.object({ update: MachineUpdateAttempt.nullable() });
export type RunnerUpdateStatus = z.infer<typeof RunnerUpdateStatus>;
