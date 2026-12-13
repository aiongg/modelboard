import { z } from 'zod';
import { AgentEntry } from './agent-entry.ts';
import { AgentId, MessageId } from './ids.ts';
import { Timestamp } from './timestamps.ts';
import type { PermissionRequestId } from './ids.ts';
import { HostEvent } from './internal.ts';

/**
 * Agent worker protocol (design §11): HTTP over the worker's unix socket
 * `<agents dir>/<agentId>.sock`. The agent host is the only client. Changes are additive: a new
 * field or message type never changes the meaning of an existing one, and both sides ignore
 * what they do not know.
 */
export const WORKER_PROTOCOL_VERSION = 4;

/**
 * The first protocol version whose workers take messages agents send with `agent_send`
 * (`MessageSource` with `peer` or `agentSend`): they quote them with their sender and report a
 * turn's `hops` with its tool calls. Earlier workers would show such a message as the user's.
 */
export const AGENT_MESSAGES_PROTOCOL = 3;

/**
 * The first protocol version whose workers know an agent's `taskId` and `role`. Earlier
 * workers publish agents without them; the host fills them in from the database.
 */
export const TASK_SESSIONS_PROTOCOL = 4;

export const workerPaths = {
  hello: () => '/worker/hello',
  /** NDJSON stream of WorkerStreamMessage; the first line is the hello. */
  events: () => '/worker/events',
  /** Body: InternalMessageInput. */
  messages: () => '/worker/messages',
  interrupt: () => '/worker/interrupt',
  /** Body: InternalPermissionInput. */
  permission: (requestId: PermissionRequestId) =>
    `/worker/permissions/${encodeURIComponent(requestId)}`,
  /** GET: the worker's live tail, as WorkerLiveResponse. Version 1 workers answer 404. */
  live: () => '/worker/live',
  /** The agent row changed (model, effort, account). */
  config: () => '/worker/config',
  /** The agent's window was closed: end the turn and the session. */
  stop: () => '/worker/stop',
  /** Body: WorkerSlotInput, the host's answer to a slot request. */
  slot: () => '/worker/slot',
  /** Body: WorkerToolResult, the outcome of a tool call the host ran for the worker. */
  toolResult: (callId: string) => `/worker/tool-calls/${encodeURIComponent(callId)}/result`,
  /**
   * Body: WorkerHandoffInput; answer: WorkerHandoffReply. Workers on releases before it answer
   * 404, and the host leaves their agents alone.
   */
  handoff: () => '/worker/handoff',
} as const;

/** Entries the worker published that the host may not find in the session file yet. */
export const WorkerLiveResponse = z.object({ entries: z.array(AgentEntry) });
export type WorkerLiveResponse = z.infer<typeof WorkerLiveResponse>;

/** Whether the worker waits for, or holds, one of the host's turn slots (MAX_RUNNING_AGENTS). */
export const WorkerSlotState = z.enum(['none', 'waiting', 'held']);
export type WorkerSlotState = z.infer<typeof WorkerSlotState>;

export const WorkerStatus = z.enum(['idle', 'queued', 'running']);
export type WorkerStatus = z.infer<typeof WorkerStatus>;

export const WorkerHello = z.looseObject({
  protocolVersion: z.number().int(),
  /** Real path of the release folder the worker runs from. */
  release: z.string(),
  agentId: AgentId,
  pid: z.number().int(),
  status: WorkerStatus,
  slot: WorkerSlotState,
});
export type WorkerHello = z.infer<typeof WorkerHello>;

export const WorkerStreamMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), hello: WorkerHello }),
  /** A project event for the host to pass on to the api. */
  z.object({ type: z.literal('event'), event: HostEvent }),
  /** The worker asks for a slot (`waiting`) or gives its slot back (`none`). */
  z.object({ type: z.literal('slot'), state: WorkerSlotState }),
  /** A tool the host runs for the worker (`open_agents`); answered at `toolResult`. */
  z.object({
    type: z.literal('tool_call'),
    callId: z.string().min(1),
    name: z.string().min(1),
    args: z.unknown(),
    /**
     * The turn making the call: the largest `hops` of the agent messages that started it, 0 for
     * a turn the user or anything else started.
     */
    hops: z.number().int().min(0).default(0),
  }),
]);
export type WorkerStreamMessage = z.infer<typeof WorkerStreamMessage>;

export const WorkerSlotInput = z.object({ granted: z.boolean() });
export type WorkerSlotInput = z.infer<typeof WorkerSlotInput>;

export const WorkerToolResult = z.object({ text: z.string(), isError: z.boolean().optional() });
export type WorkerToolResult = z.infer<typeof WorkerToolResult>;

/**
 * The host asks for an automatic handoff turn. The worker runs it only if the agent is still as
 * the host saw it: idle with nothing open, its last turn ended at `afterActivityAt`, no handoff
 * since, and the turn can start before `notAfter` (when the prompt cache expires).
 */
export const WorkerHandoffInput = z.object({
  messageId: MessageId,
  text: z.string().trim().min(1),
  afterActivityAt: Timestamp,
  notAfter: Timestamp,
});
export type WorkerHandoffInput = z.infer<typeof WorkerHandoffInput>;

export const WorkerHandoffReply = z.object({ queued: z.boolean() });
export type WorkerHandoffReply = z.infer<typeof WorkerHandoffReply>;
