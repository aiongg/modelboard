import { z } from 'zod';
import { TokenUsage } from './agent.ts';
import { AgentId, EntryId, PermissionRequestId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

const EntryBase = z.object({
  id: EntryId,
  agentId: AgentId,
  /** Position in the agent's transcript, from 1; assigned when the entry is first stored. */
  seq: z.number().int().positive(),
  createdAt: Timestamp,
});

export const MessageSource = z.union([z.literal('user'), z.object({ agentId: AgentId })]);
export type MessageSource = z.infer<typeof MessageSource>;

export const UserMessageEntry = EntryBase.extend({
  kind: z.literal('user_message'),
  text: z.string(),
  source: MessageSource,
});

export const AssistantTextEntry = EntryBase.extend({
  kind: z.literal('assistant_text'),
  text: z.string(),
});

/** Often empty: the SDK may omit thinking text from what it displays. */
export const ThinkingEntry = EntryBase.extend({ kind: z.literal('thinking'), text: z.string() });

export const ToolResult = z.object({ text: z.string(), isError: z.boolean() });
export type ToolResult = z.infer<typeof ToolResult>;

export const ToolCallEntry = EntryBase.extend({
  kind: z.literal('tool_call'),
  toolUseId: z.string().min(1),
  name: z.string().min(1),
  input: z.unknown(),
  /** Set for calls made inside a subagent. */
  parentToolUseId: z.string().min(1).nullable(),
  result: ToolResult.nullable(),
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

/** Model changed, interrupted, host restarted… */
export const NoticeEntry = EntryBase.extend({ kind: z.literal('notice'), text: z.string() });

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

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An entry before it is stored: the store assigns `seq`, or keeps it on an update. */
export type AgentEntryDraft = DistributiveOmit<AgentEntry, 'seq'>;
