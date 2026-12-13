import {
  AgentId,
  MachineId,
  Project,
  ProjectId,
  withProjectNames,
  type MessageAttachment,
  type Timestamp,
} from '@modelboard/shared';
import { z } from 'zod';
import type { StoredMessage } from '../state/agentsStore.svelte.ts';
import type { MachineProjects } from '../state/projectsStore.svelte.ts';
import type { SaveOp } from '../sync/saveQueue.ts';
import type { QueuedWrite } from '../sync/writeQueue.ts';
import type { TaskWrite } from '../core/taskWrites.ts';
import type { HistorySearchInput } from '../core/history.ts';
import { USAGE_RANGES, type UsageInput } from '../core/usageReport.ts';
import { INPUT_DEVICE_PREFERENCES } from '../core/wheel.ts';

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
  retryable: z.boolean().default(false),
  handoff: z.boolean().optional(),
  pickedUpFrom: z.object({ itemId: z.string().nullable(), title: z.string() }).optional(),
}) as unknown as z.ZodType<StoredMessage>;

const SavedItemOp = z.looseObject({
  kind: z.enum(['createItem', 'updateItem', 'deleteItem']),
  itemId: z.string(),
});
const SavedAgentOp = z.looseObject({
  kind: z.enum(['createAgent', 'pickUpAgent']),
  input: z.looseObject({ agentId: z.string() }),
});

/** An earlier release also saved ops that put a chat's window back; they are dropped. */
const withoutWindowOps = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.filter(
        (op: unknown) =>
          typeof op !== 'object' || op === null || !('kind' in op) || op.kind !== 'openAgentWindow',
      )
    : value;

export const SavedOps = z.preprocess(
  (value) => withoutWindowOps(withProjectNames(value)),
  z.array(z.union([SavedItemOp, SavedAgentOp])),
) as unknown as z.ZodType<SaveOp[]>;

export const SavedTimestamp = z.iso.datetime() as unknown as z.ZodType<Timestamp>;

export const SavedMachineId = MachineId;

export const SavedMachineProjects = z.preprocess(
  (value) =>
    typeof value === 'object' && value !== null && 'workspaces' in value
      ? { ...value, projects: value.workspaces }
      : value,
  z.object({ homeDir: z.string(), projects: z.array(Project) }),
) as unknown as z.ZodType<MachineProjects>;

/** A device preference: the input device, a flag, or the last chat. */
export const SavedDevicePref = z.preprocess(
  withProjectNames,
  z.union([
    z.enum(INPUT_DEVICE_PREFERENCES),
    z.boolean(),
    z.number(),
    z.object({ projectId: ProjectId, agentId: AgentId }),
  ]),
);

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
