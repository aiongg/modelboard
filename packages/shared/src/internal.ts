import { z } from 'zod';
import {
  MESSAGE_TEXT_MAX,
  MessageFields,
  messageHasContent,
  PermissionDecisionInput,
} from './api.ts';
import { AgentEntry, AgentEntryKind, MessageSource, PickupSnapshot } from './agent-entry.ts';
import { BoardItem } from './board-item.ts';
import { AccountRef, Effort, ModelId } from './agent.ts';
import { BoardEvent, ProjectEvent } from './events.ts';
import { AskAnswer } from './task.ts';
import type { EntryId, PermissionRequestId, TaskId } from './ids.ts';
import { AgentId, ProjectId } from './ids.ts';

/**
 * Internal link between the api and the agent host: HTTP over a unix socket. Only the api
 * process calls it; browsers never see these routes.
 */
export const internalPaths = {
  agentMessages: (id: AgentId) => `/internal/agents/${id}/messages`,
  /** Events the api's own writes produced: task events to route, and `settings.changed`. */
  taskEvents: () => '/internal/task-events',
  agentInterrupt: (id: AgentId) => `/internal/agents/${id}/interrupt`,
  agentPermission: (id: AgentId, requestId: PermissionRequestId) =>
    `/internal/agents/${id}/permissions/${encodeURIComponent(requestId)}`,
  /** The agent row changed (model, effort, account); the host reloads it. Body: InternalConfigInput. */
  agentConfig: (id: AgentId) => `/internal/agents/${id}/config`,
  /** GET: entries with seq > `after`, as ListEntriesResponse. */
  agentEntries: (id: AgentId, after?: number) =>
    after === undefined
      ? `/internal/agents/${id}/entries`
      : `/internal/agents/${id}/entries?after=${after}`,
  /** GET: the entries of the sub-agent run started by tool call `toolUseId`, as ListEntriesResponse. */
  agentStepEntries: (id: AgentId, toolUseId: string) =>
    `/internal/agents/${id}/steps/${encodeURIComponent(toolUseId)}`,
  /** GET: the transcript's first or last entries, as ListEntriesResponse. */
  agentTranscriptEnd: (id: AgentId, end: TranscriptEnd, query: TranscriptEndQuery) =>
    `/internal/agents/${id}/entries/${end}?limit=${String(query.limit)}` +
    (query.kinds === undefined ? '' : `&kinds=${query.kinds.join(',')}`),
  /** GET: one transcript entry, as FindEntryResponse. */
  agentEntry: (id: AgentId, entryId: EntryId) =>
    `/internal/agents/${id}/entry/${encodeURIComponent(entryId)}`,
  /**
   * POST: puts a fork's conversation in place (`Agent.forkedFrom`): its Claude session and the
   * original's marks before the message. Answers 202 once done; a repeat does nothing.
   */
  agentFork: (id: AgentId) => `/internal/agents/${id}/fork`,
  /** POST RewindAgentInput: rewinds the chat (`Agent.rewinds`), answered with RewindAgentResponse. */
  agentRewind: (id: AgentId) => `/internal/agents/${id}/rewind`,
  /** The agent's window was closed. */
  agentStop: (id: AgentId) => `/internal/agents/${id}/stop`,
  /** GET: the agents whose process runs, on every linked computer, as LiveAgentsResponse. */
  liveAgents: () => '/internal/agents/live',
  models: () => '/internal/models',
  transcriptRetention: () => '/internal/transcript-retention',
  /** `account` null: the default Claude config directory. */
  commands: (cwd: string, account: string | null) =>
    `/internal/commands?cwd=${encodeURIComponent(cwd)}` +
    (account === null ? '' : `&account=${encodeURIComponent(account)}`),
  /** POST InternalSummarizeInput: one short model call, answered with InternalSummarizeResponse. */
  summarize: () => '/internal/summarize',
  /** POST: refresh a task's catch-up (the owner asked), answered with CatchupRefreshResponse. */
  catchupRefresh: (id: TaskId) => `/internal/tasks/${id}/catchup/refresh`,
  events: () => '/internal/events',
  health: () => '/internal/health',
  /**
   * POST: the host answers 202, closes its supervisor and exits for its service manager to start
   * it again; agent workers keep running. 409 when it cannot restart itself.
   */
  restart: () => '/internal/restart',
  /** GET: workers on releases from before the runner protocol, as PreRunnerWorkersResponse. */
  preRunnerWorkers: () => '/internal/workers/pre-runner',
  /** POST: stops the idle ones (the next message starts the current release), then as GET. */
  stopPreRunnerWorkers: () => '/internal/workers/pre-runner/stop',
} as const;

/** Workers of releases from before the runner protocol: idle ones, and those mid-turn. */
export const PreRunnerWorkersResponse = z.object({
  idle: z.array(z.string()),
  busy: z.array(z.string()),
});
export type PreRunnerWorkersResponse = z.infer<typeof PreRunnerWorkersResponse>;

export const LiveAgentsResponse = z.object({ agentIds: z.array(AgentId) });
export type LiveAgentsResponse = z.infer<typeof LiveAgentsResponse>;

export const TranscriptEnd = z.enum(['first', 'last']);
export type TranscriptEnd = z.infer<typeof TranscriptEnd>;

export const TRANSCRIPT_END_MAX = 1_000;

/** GET /internal/agents/:id/entry/:entryId; `entry` null when the transcript has none. */
export const FindEntryResponse = z.object({ entry: AgentEntry.nullable() });
export type FindEntryResponse = z.infer<typeof FindEntryResponse>;

/** GET /internal/agents/:id/entries/:end. `kinds`: comma-separated; all kinds when absent. */
export const TranscriptEndQuery = z.object({
  limit: z.coerce.number().int().min(1).max(TRANSCRIPT_END_MAX),
  kinds: z
    .string()
    .transform((list) => list.split(','))
    .pipe(z.array(AgentEntryKind))
    .optional(),
});
export type TranscriptEndQuery = z.infer<typeof TranscriptEndQuery>;

const RunSettingsInput = z.object({
  model: ModelId,
  effort: Effort,
  account: AccountRef.nullable(),
});

/**
 * The agent row's model, effort and account before and after the change, for the transcript's
 * line about it. Also the body of `workerPaths.config()`. Null when the sender did not know them.
 */
export const InternalConfigInput = z.object({
  before: RunSettingsInput.nullable().default(null),
  after: RunSettingsInput.nullable().default(null),
  /**
   * Why the account changed, written as the transcript's line about it in place of the plain
   * one, e.g. "Moved to account C: account A reached its weekly limit."
   */
  reason: z.string().max(500).optional(),
});
export type InternalConfigInput = z.infer<typeof InternalConfigInput>;

/**
 * POST /internal/agents/:id/messages. A pickup's first message may be empty. `handoff`: a
 * handoff request the user asked for, `text` its instruction; it runs as a turn of its own.
 * Workers on earlier releases ignore the field and run the instruction as a plain message.
 * `titleText`: what an untitled agent is titled from instead of `text`; '' for none (a task
 * packet, when the owner's own message follows).
 * `config`: the user changed the model or effort with this message; the api has written the
 * agent row. The message waits for a turn of its own, which applies the change as it starts.
 * Workers on earlier releases ignore the field; the host reloads their config first.
 */
export const InternalMessageInput = MessageFields.extend({
  source: MessageSource,
  pickup: PickupSnapshot.optional(),
  handoff: z.boolean().optional(),
  titleText: z.string().max(MESSAGE_TEXT_MAX).optional(),
  /**
   * May go into a running turn though another agent sent it. Workers take every message into the
   * running turn; those of earlier releases did so for an agent's message only with this flag,
   * and the host sets it for them.
   */
  midTurn: z.boolean().optional(),
  config: InternalConfigInput.optional(),
  /**
   * The attached items, for a worker on a machine: it has no copy of the hub's boards. Null for
   * a kind the worker's release doesn't know.
   */
  attachedItems: z.array(BoardItem.nullable().catch(null)).optional(),
}).refine((input) => messageHasContent(input) || input.pickup !== undefined, {
  error: 'A message needs text or an attachment',
});
export type InternalMessageInput = z.infer<typeof InternalMessageInput>;

/** POST /internal/agents/:id/permissions/:requestId */
export const InternalPermissionInput = PermissionDecisionInput.extend({
  /** The owner answered the request's ask (same id); its answer is stored with the ask. */
  fromAsk: z.boolean().optional(),
  /**
   * With `fromAsk`: the ask's answer. A worker on a machine has no copy of the ask, so the
   * answer to an `AskUserQuestion` travels with the decision.
   */
  answer: AskAnswer.optional(),
});
export type InternalPermissionInput = z.infer<typeof InternalPermissionInput>;

/**
 * GET /internal/events: SSE of host events. Each carries the project it belongs to so the
 * api can fan it out to that project's browsers.
 */
/** An event from the agent host: a project's, or one of the owner's board. */
export const HostEvent = z.union([
  z.object({ projectId: ProjectId, event: ProjectEvent }),
  z.object({ board: BoardEvent }),
]);
export type HostEvent = z.infer<typeof HostEvent>;

export const InternalHealthResponse = z.object({
  status: z.literal('ok'),
  /** The host's `MAX_RUNNING_AGENTS`: this computer's limit while the settings give none. */
  defaultMaxRunningAgents: z.number().optional(),
});
export type InternalHealthResponse = z.infer<typeof InternalHealthResponse>;

/** Largest prompt the host passes to a summarizing model, in characters. */
export const SUMMARIZE_PROMPT_MAX = 100_000;

/**
 * POST /internal/summarize: one turn of `model`, with no tools, no permission prompts and no
 * saved session; no agent, window or transcript comes of it.
 */
export const InternalSummarizeInput = z.object({
  model: z.string().min(1).max(100),
  system: z.string().max(10_000),
  prompt: z.string().min(1).max(SUMMARIZE_PROMPT_MAX),
});
export type InternalSummarizeInput = z.infer<typeof InternalSummarizeInput>;

export const InternalSummarizeResponse = z.object({ text: z.string(), model: z.string() });
export type InternalSummarizeResponse = z.infer<typeof InternalSummarizeResponse>;
