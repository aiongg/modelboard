import { z } from 'zod';
import { AgentEntry } from './agent-entry.ts';
import { AccountRef } from './agent.ts';
import { AgentId, AskId, MessageId } from './ids.ts';
import { Timestamp } from './timestamps.ts';
import type { PermissionRequestId } from './ids.ts';
import { HostEvent } from './internal.ts';
import { AskAnswer, AskOption, StallReason, TurnEndKind } from './task.ts';

/**
 * Agent worker protocol (design §11): HTTP over the worker's unix socket
 * `<agents dir>/<agentId>.sock`. The agent host is the only client. Changes are additive: a new
 * field or message type never changes the meaning of an existing one, and both sides ignore
 * what they do not know.
 */
export const WORKER_PROTOCOL_VERSION = 9;

/**
 * The first protocol version whose workers on a machine in runner mode write task signals to the
 * outbox, and ask the host whether their task is an open sub-task (`OPEN_SUBTASK_TOOL`).
 */
export const RUNNER_SIGNALS_PROTOCOL = 6;

/** The reserved tool name of the worker's request for its task's open sub-task key. */
export const OPEN_SUBTASK_TOOL = '__open_subtask';

/**
 * The reserved tool name with which a machine's worker asks for the `remindBusyAboveTokens`
 * setting, which the hub holds; only workers of releases that remind their agent themselves do: the number as text, or empty for no reminders. After an error
 * (a host that does not know the name) the worker sends no reminder.
 */
export const REMIND_BUSY_ABOVE_TOOL = '__remind_busy_above';

/**
 * The reserved tool names of MCP proxying. A worker asks the host which upstream tools its agent
 * may use (`MCP_TOOLS_TOOL`, answered with an `McpToolsReply` as JSON text) and forwards each
 * call (`MCP_CALL_TOOL`, with `McpCallArgs`). A host that does not know the names answers with
 * an error, and the worker offers no proxied tools; a worker that does not know them never asks.
 */
export const MCP_TOOLS_TOOL = '__mcp_tools';
export const MCP_CALL_TOOL = '__mcp_call';

/** One tool of an upstream MCP server; `inputSchema` is the upstream JSON Schema, carried as is. */
export const McpProxiedTool = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.record(z.string(), z.unknown()).optional(),
});
export type McpProxiedTool = z.infer<typeof McpProxiedTool>;

export const McpProxiedServer = z.object({
  name: z.string().min(1),
  instructions: z.string().optional(),
  tools: z.array(McpProxiedTool),
});
export type McpProxiedServer = z.infer<typeof McpProxiedServer>;

export const McpToolsReply = z.object({ servers: z.array(McpProxiedServer).default([]) });
export type McpToolsReply = z.infer<typeof McpToolsReply>;

export const McpCallArgs = z.object({
  server: z.string().min(1),
  tool: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export type McpCallArgs = z.infer<typeof McpCallArgs>;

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

/**
 * The first protocol version whose workers hold task sessions to the protocol (the Stop hook)
 * and send `task` messages (turn ends, stalls, asks). The host expects none from earlier ones.
 */
export const TASK_SIGNALS_PROTOCOL = 5;

/**
 * The first protocol version whose workers take a permission decision's `answers` to an
 * `AskUserQuestion` call. Earlier ones would let the call go on without them.
 */
export const QUESTION_ANSWERS_PROTOCOL = 7;

/**
 * The first protocol version whose workers take a message's `config` (InternalMessageInput):
 * they apply it as the message's turn starts. Earlier ones need the config reload first.
 */
export const MESSAGE_CONFIG_PROTOCOL = 8;

/**
 * The first protocol version whose workers quote a relayed owner message (`MessageSource`'s
 * `ownerQuote`) as verified. Earlier ones would show the relaying agent's note alone.
 */
export const OWNER_QUOTES_PROTOCOL = 9;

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
  /** The agent row changed (model, effort, account). Body: InternalConfigInput. */
  config: () => '/worker/config',
  /** The agent was stopped (its chat closed): end the turn and the session. */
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

/** Why a task session's turn ended badly, as the worker saw it. */
export const WorkerTurnStall = z.object({
  reason: StallReason,
  detail: z.string().max(2_000).nullable(),
  /** For `usage_limit`: when the limit resets, if known. */
  resetsAt: Timestamp.nullable(),
});
export type WorkerTurnStall = z.infer<typeof WorkerTurnStall>;

/**
 * What a worker tells the host about its agent's session on a task (design §4.2, §4.4); the host
 * records it on the task. Workers send these only for agents with a task.
 */
export const WorkerTaskSignal = z.discriminatedUnion('kind', [
  /** A turn started: an earlier stall no longer holds. */
  z.object({ kind: z.literal('turn_started') }),
  z.object({
    kind: z.literal('turn_ended'),
    startedAt: Timestamp,
    /** The last protocol tool the turn called; `none` when it called none. */
    ended: TurnEndKind,
    stall: WorkerTurnStall.nullable(),
    /** The turn's last assistant text, kept as a note when the turn ends without a report. */
    lastText: z.string().nullable(),
    /** The turn ended on a question in prose even after it was told to use `ask`. */
    proseQuestion: z.boolean(),
    /** The user stopped the turn: it says nothing about where the task stands. */
    interrupted: z.boolean().default(false),
  }),
  /** Claude Code compacted the conversation instead of the session handing off. */
  z.object({ kind: z.literal('compacted'), trigger: z.enum(['manual', 'auto']) }),
  /** A tool permission request or an `AskUserQuestion` call waits; its ask has this id. */
  z.object({
    kind: z.literal('ask_opened'),
    askId: AskId,
    askKind: z.enum(['approval', 'question']),
    text: z.string().min(1),
    options: z.array(AskOption),
  }),
  /** The request was settled outside the ask: in the permission prompt, or it was withdrawn. */
  z.object({
    kind: z.literal('ask_settled'),
    askId: AskId,
    answer: AskAnswer,
    by: z.enum(['owner', 'system']),
  }),
]);
export type WorkerTaskSignal = z.infer<typeof WorkerTaskSignal>;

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
  /** Something the host records on the agent's task. Hosts before it skip the line. */
  z.object({ type: z.literal('task'), signal: WorkerTaskSignal }),
  /**
   * A turn ended at the account's usage limit; `resetsAt` when known. The host may move the chat
   * to another account and continue it. Hosts before it skip the line. `account`: the account the
   * turn ran on (null: the active one), which is not the chat's when that changed during the
   * turn; earlier workers leave it out.
   */
  z.object({
    type: z.literal('turn_limit'),
    resetsAt: Timestamp.nullable(),
    account: AccountRef.nullable().optional(),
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
