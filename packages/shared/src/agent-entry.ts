import { z } from 'zod';
import { Effort, ModelId, TokenUsage } from './agent.ts';
import { ItemKind } from './board-item.ts';
import { AgentId, EntryId, ItemId, PermissionRequestId } from './ids.ts';
import { Timestamp } from './timestamps.ts';
import { WorkflowProgress } from './workflow.ts';

const EntryBase = z.object({
  id: EntryId,
  agentId: AgentId,
  /** Position in the agent's transcript, from 1; assigned when the entry is first stored. */
  seq: z.number().int().positive(),
  createdAt: Timestamp,
});

/**
 * An agent on another machine (`peer.ts`). `agentId` is that agent's id on its own machine. It
 * sits beside `peer` rather than inside it so that releases without this variant, whose agent
 * source strips unknown keys, read a peer message as one from another agent.
 */
export const PeerMessageSource = z.object({
  agentId: AgentId,
  peer: z.object({
    machineId: z.string().max(40),
    machineName: z.string().max(200),
    title: z.string().max(200),
  }),
  /** Its place in a chain of agent messages (`PEER_HOPS_MAX`); absent counts as 1. */
  hops: z.number().int().min(1).optional(),
});
export type PeerMessageSource = z.infer<typeof PeerMessageSource>;

/** The longest owner text a verified quote carries. */
export const OWNER_QUOTE_TEXT_MAX = 4_000;
/** How much of the agent message an owner's message answered a quote carries. */
export const OWNER_QUOTE_ANSWERED_MAX = 1_500;

/**
 * A message the owner typed in a chat, as the agent host read it from that chat's transcript
 * for `owner_quote_send` (`ownerQuoteFor` in core). Only the host builds one.
 */
export const OwnerQuote = z.object({
  /** The owner's message entry, in the chat `agentId`. */
  entryId: EntryId,
  agentId: AgentId,
  text: z.string().max(OWNER_QUOTE_TEXT_MAX),
  /** Whether `text` is cut to `OWNER_QUOTE_TEXT_MAX`. */
  cut: z.boolean().default(false),
  at: Timestamp,
  chatTitle: z.string().max(200),
  /** The task the chat is a session of; null for a chat. */
  task: z.object({ key: z.string().max(40), title: z.string().max(200) }).nullable(),
  /** The last thing the agent said before the owner's message, trimmed; null for none. */
  answered: z
    .string()
    .max(OWNER_QUOTE_ANSWERED_MAX + 1)
    .nullable(),
});
export type OwnerQuote = z.infer<typeof OwnerQuote>;

/** The peer variant comes first: the agent variant would take a peer source and drop `peer`. */
export const MessageSource = z.union([
  z.literal('user'),
  PeerMessageSource,
  z.object({
    agentId: AgentId,
    /**
     * Sent with the `agent_send` tool, rather than as the first prompt of an agent it opened.
     * Releases without it read the message as any other agent's.
     */
    agentSend: z.literal(true).optional(),
    /** With `agentSend`: its place in a chain of agent messages; absent counts as 1. */
    hops: z.number().int().min(1).optional(),
    /**
     * The sender's title. The hub's host fills it in for an agent on a machine, whose database
     * has no row for the sender.
     */
    title: z.string().max(200).optional(),
    /**
     * With `agentSend`: the message relays this message of the owner (`owner_quote_send`), and
     * its text is the relaying agent's note. Releases without it read the note alone.
     */
    ownerQuote: OwnerQuote.optional(),
  }),
]);
export type MessageSource = z.infer<typeof MessageSource>;

/** A board item attached to a message, as it was when the message was sent. */
export const AttachmentSnapshot = z.object({
  itemId: ItemId,
  /** Null when the item no longer existed on the agent's board. */
  item: z
    .object({
      kind: ItemKind,
      /** A note's first line, an agent's title. */
      title: z.string(),
      /** What the agent received as the item's content. */
      content: z.string(),
    })
    .nullable(),
});
export type AttachmentSnapshot = z.infer<typeof AttachmentSnapshot>;

/**
 * The chat a message picks up from: the user moved on to a new chat rather than have a large,
 * idle one reread. `context` is what the agent received about the old chat, before the text.
 */
export const PickupSnapshot = z.object({
  agentId: AgentId,
  /** The old chat's window when the message was sent; null when it had none. */
  itemId: ItemId.nullable(),
  title: z.string(),
  context: z.string(),
  /** The request that started the chain of chats, carried to the next pickup. */
  firstRequest: z.string().nullable().default(null),
  /** A fork's note (`Agent.forkedFrom`) rather than a pickup's digest; not shown as a pickup. */
  fork: z.boolean().default(false),
  /** `context` tells of a chat that ran out of context, as it was then: it is not built anew. */
  ranOut: z.literal(true).optional(),
});
export type PickupSnapshot = z.infer<typeof PickupSnapshot>;

export const UserMessageEntry = EntryBase.extend({
  kind: z.literal('user_message'),
  text: z.string(),
  source: MessageSource,
  attachments: z.array(AttachmentSnapshot).default([]),
  pickup: PickupSnapshot.nullable().default(null),
  /**
   * A handoff request; the reply to it is the handoff. Its source is `user`. Sent by the agent
   * host by itself while the chat's prompt cache was still warm, unless `manualHandoff`.
   */
  handoff: z.boolean().default(false),
  /** The user asked for this handoff request. */
  manualHandoff: z.boolean().default(false),
  /**
   * Sent to the agent during a running turn, which takes it in at its next step; it may still
   * run as a turn of its own when the turn ends first.
   */
  midTurn: z.boolean().default(false),
  /**
   * Sent mid-turn and not taken in yet: the turn reads it at its next step. It shows after the
   * turn's output until the turn takes it in or it runs as a turn of its own.
   */
  awaitingStep: z.boolean().optional(),
  /**
   * Went to Claude in one prompt with the user message before it (a task packet and the owner's
   * first message): it shows with that message, delivered when that one is.
   */
  joinsPrompt: z.boolean().optional(),
  /**
   * Claude's session file holds the message's prompt line, so Claude has it: it shows where it
   * is and never waits for a running turn to end. Set on entries read from the file.
   */
  inFile: z.boolean().optional(),
  /**
   * Modelboard delivered the message and stored it. Absent on a message only Claude's session
   * file holds, which Claude Code wrote there itself (hook feedback, notifications).
   */
  sent: z.literal(true).optional(),
});

export const AssistantTextEntry = EntryBase.extend({
  kind: z.literal('assistant_text'),
  text: z.string(),
});

/** Often empty: the SDK may omit thinking text from what it displays. */
export const ThinkingEntry = EntryBase.extend({ kind: z.literal('thinking'), text: z.string() });

export const ToolResult = z.object({ text: z.string(), isError: z.boolean() });
export type ToolResult = z.infer<typeof ToolResult>;

export const SUBAGENT_STATUSES = ['running', 'done', 'failed'] as const;

/**
 * What the chat shows of a sub-agent run, on the Agent tool call that started it. The run's own
 * steps are not in the transcript: `apiPaths.agentStepEntries` serves them on demand.
 */
export const SubagentStep = z.object({
  /** The `subagent_type` the call asked for; null when it named none. */
  agentType: z.string().nullable(),
  description: z.string().nullable(),
  model: z.string().nullable(),
  status: z.enum(SUBAGENT_STATUSES),
  startedAt: Timestamp.nullable(),
  /** Null while running, or when the end is unknown. */
  endedAt: Timestamp.nullable(),
  /** Tool calls the sub-agent has made so far. */
  toolCount: z.number().int().min(0),
  tokens: z.number().int().min(0).nullable(),
});
export type SubagentStep = z.infer<typeof SubagentStep>;

export const ToolCallEntry = EntryBase.extend({
  kind: z.literal('tool_call'),
  toolUseId: z.string().min(1),
  name: z.string().min(1),
  input: z.unknown(),
  /** Set for calls made inside a subagent. */
  parentToolUseId: z.string().min(1).nullable(),
  result: ToolResult.nullable(),
  /** Set on Agent/Task calls. Workers of earlier releases send none. */
  subagent: SubagentStep.nullable().default(null),
  /** Set on a Workflow call once its run ended: the agents' final states. */
  workflow: WorkflowProgress.nullable().default(null),
});

export const PERMISSION_DECISIONS = ['pending', 'allowed', 'denied'] as const;

export const PermissionRequestEntry = EntryBase.extend({
  kind: z.literal('permission_request'),
  requestId: PermissionRequestId,
  toolName: z.string().min(1),
  input: z.unknown(),
  title: z.string().nullable(),
  reason: z.string().nullable(),
  decision: z.enum(PERMISSION_DECISIONS),
  /** The owner's answers to an `AskUserQuestion` call, by question text; null for other tools. */
  answers: z.record(z.string(), z.string()).nullable().default(null),
});

export const TurnResultEntry = EntryBase.extend({
  kind: z.literal('turn_result'),
  durationMs: z.number().min(0),
  isError: z.boolean(),
  stopReason: z.string().nullable(),
  error: z.string().nullable(),
  /** This turn only, not the running total. */
  usage: TokenUsage,
  costUsd: z.number().min(0),
});

/** What a change to the agent row's model or effort changed; a field that stayed is absent. */
export const ConfigChange = z.object({
  model: z.object({ from: ModelId, to: ModelId }).optional(),
  effort: z.object({ from: Effort, to: Effort }).optional(),
});
export type ConfigChange = z.infer<typeof ConfigChange>;

/** Model changed, interrupted, host restarted… */
export const NoticeEntry = EntryBase.extend({
  kind: z.literal('notice'),
  text: z.string(),
  /** Set on the notice a model or effort change writes; `text` says the same in words. */
  config: ConfigChange.optional(),
});

/** The model and effort an agent ran on, and the account. */
export interface RunSettings {
  readonly model: string;
  readonly effort: Effort;
  readonly account: string | null;
}

/** The model and effort change from `before` to `after`; null when neither changed. */
export const configChange = (before: RunSettings, after: RunSettings): ConfigChange | null => {
  const change: ConfigChange = {
    ...(before.model !== after.model && { model: { from: before.model, to: after.model } }),
    ...(before.effort !== after.effort && { effort: { from: before.effort, to: after.effort } }),
  };
  return change.model || change.effort ? change : null;
};

/** The change in words, for readers that do not know `config`: "Model: sonnet → opus". */
export const configChangeText = (change: ConfigChange): string =>
  [
    change.model && `Model: ${change.model.from} → ${change.model.to}`,
    change.effort && `Effort: ${change.effort.from} → ${change.effort.to}`,
  ]
    .filter(Boolean)
    .join(' · ');

/** Persisted transcript entry. Entries are appended, and updated in place by id. */
export const AgentEntry = z.discriminatedUnion('kind', [
  UserMessageEntry,
  AssistantTextEntry,
  ThinkingEntry,
  ToolCallEntry,
  PermissionRequestEntry,
  TurnResultEntry,
  NoticeEntry,
]);
export type AgentEntry = z.infer<typeof AgentEntry>;
export type AgentEntryKind = AgentEntry['kind'];
export const AgentEntryKind = z.enum(
  AgentEntry.options.map((o) => o.shape.kind.value) as [AgentEntryKind, ...AgentEntryKind[]],
);

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An entry before it is stored: the store assigns `seq`, or keeps it on an update. */
export type AgentEntryDraft = DistributiveOmit<AgentEntry, 'seq'>;
