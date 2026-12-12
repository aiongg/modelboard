import { MachineId, Workspace, type MessageAttachment, type Timestamp } from '@modelboard/shared';
import { z } from 'zod';
import type { StoredMessage } from '../state/agentsStore.svelte.ts';
import type { MachineWorkspaces } from '../state/workspacesStore.svelte.ts';
import type { SaveOp } from '../sync/saveQueue.ts';
import type { HistorySearchInput } from '../core/history.ts';
import { USAGE_RANGES, type UsageInput } from '../core/usageReport.ts';

// This app wrote these records, so the checks only guard against corrupt or foreign data.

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

export const SavedOps = z.array(
  z.looseObject({
    kind: z.enum([
      'createItem',
      'createAgent',
      'openAgentWindow',
      'pickUpAgent',
      'updateItem',
      'deleteItem',
    ]),
    itemId: z.string(),
  }),
) as unknown as z.ZodType<SaveOp[]>;

export const SavedTimestamp = z.iso.datetime() as unknown as z.ZodType<Timestamp>;

export const SavedMachineId = MachineId;

export const SavedMachineWorkspaces = z.object({
  homeDir: z.string(),
  workspaces: z.array(Workspace),
}) as unknown as z.ZodType<MachineWorkspaces>;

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
