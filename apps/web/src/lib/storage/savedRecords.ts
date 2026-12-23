import { withProjectNames, type MessageAttachment, type Timestamp } from '@modelboard/shared';
import { z } from 'zod';
import type { HandoffRequest } from '../core/activeAgents.ts';
import type { StoredMessage } from '../state/agentsStore.svelte.ts';
import type { SaveOp } from '../sync/saveQueue.ts';
import type { QueuedWrite } from '../sync/writeQueue.ts';
import type { TaskWrite } from '../core/taskWrites.ts';
import type { HistorySearchInput } from '../core/history.ts';
import type { RunChoice } from '../core/runChoice.ts';
import { USAGE_RANGES, type UsageInput } from '../core/usageReport.ts';

// This app wrote these records, so the checks only guard against corrupt or foreign data.
// Records saved before workspaces were called projects pass through `withProjectNames`.

export const SavedAttachments = z
  .array(z.object({ itemId: z.string() }))
  .default([]) as unknown as z.ZodType<readonly MessageAttachment[]>;

export const SavedMessage = z.object({
  agentId: z.string(),
  id: z.string(),
  text: z.string(),
  attachments: SavedAttachments,
  createdAt: z.string(),
  failed: z.boolean(),
  sent: z.boolean().optional(),
  retryable: z.boolean().default(false),
  handoff: z.boolean().optional(),
  pickedUpFrom: z.object({ itemId: z.string().nullable(), title: z.string() }).optional(),
  run: z.object({ model: z.string(), effort: z.string() }).optional(),
}) as unknown as z.ZodType<StoredMessage>;

export const SavedHandoffRequest = z.object({
  messageId: z.string(),
  name: z.string(),
  askedAt: z.number(),
  before: z.string().nullable(),
  sent: z.boolean(),
}) as unknown as z.ZodType<HandoffRequest>;

export const SavedRunChoice = z.object({
  model: z.string(),
  effort: z.string(),
}) as unknown as z.ZodType<RunChoice>;

const SavedItemOp = z.looseObject({
  kind: z.enum(['createItem', 'updateItem', 'deleteItem']),
  itemId: z.string(),
});
const SavedAgentOp = z.looseObject({
  kind: z.enum(['createAgent', 'pickUpAgent', 'forkAgent']),
  input: z.looseObject({ agentId: z.string() }),
});
const SavedRewindOp = z.looseObject({
  kind: z.literal('rewindAgent'),
  agentId: z.string(),
  fromSeq: z.number(),
  input: z.looseObject({ rewindId: z.string(), entryId: z.string() }),
});

const WINDOW_OWNING_KINDS = new Set(['createAgent', 'pickUpAgent', 'openAgentWindow']);
const kindOf = (op: unknown): unknown =>
  typeof op === 'object' && op !== null && 'kind' in op ? op.kind : undefined;

/**
 * An earlier release also saved ops that put a chat's window back; they are dropped. In a
 * lane that created or picked up an agent, its item ops targeted that agent's old window item,
 * which no longer exists, so they are dropped too.
 */
const withoutWindowOps = (value: unknown): unknown => {
  if (!Array.isArray(value)) return value;
  const hadWindow = value.some((op: unknown) => WINDOW_OWNING_KINDS.has(kindOf(op) as string));
  return value.filter((op: unknown) => {
    const kind = kindOf(op);
    if (kind === 'openAgentWindow') return false;
    return !(hadWindow && (kind === 'updateItem' || kind === 'deleteItem'));
  });
};

export const SavedOps = z.preprocess(
  (value) => withoutWindowOps(withProjectNames(value)),
  z.array(z.union([SavedItemOp, SavedAgentOp, SavedRewindOp])),
) as unknown as z.ZodType<SaveOp[]>;

export const SavedTimestamp = z.iso.datetime() as unknown as z.ZodType<Timestamp>;

/** A device preference: a flag, a width or a text. */
export const SavedDevicePref = z.union([z.boolean(), z.number(), z.string()]);

/** The history search screen's query and filters; a field that doesn't parse falls back. */
export const SavedHistorySearch = z.object({
  query: z.string().catch(''),
  mode: z.enum(['fts', 'hybrid', 'vec']).catch('fts'),
  project: z.string().catch(''),
  account: z.string().catch(''),
  since: z.string().catch(''),
  until: z.string().catch(''),
  mainOnly: z.boolean().catch(false),
}) as unknown as z.ZodType<HistorySearchInput>;

/** The Usage screen's range and filters; a field that doesn't parse falls back. */
export const SavedUsageInput = z.object({
  range: z.enum(USAGE_RANGES).catch('30d'),
  since: z.string().catch(''),
  until: z.string().catch(''),
  project: z.string().catch(''),
  account: z.string().catch(''),
}) as unknown as z.ZodType<UsageInput>;

/** A task, ask or board write not yet taken by the server; it was checked when queued. */
export const SavedTaskWrite = z.object({
  seq: z.number(),
  op: z.looseObject({ kind: z.string() }),
}) as unknown as z.ZodType<QueuedWrite<TaskWrite>>;
