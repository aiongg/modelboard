import { MachineId, Workspace, type MessageAttachment, type Timestamp } from '@modelboard/shared';
import { z } from 'zod';
import type { StoredMessage } from '../state/agentsStore.svelte.ts';
import type { MachineWorkspaces } from '../state/workspacesStore.svelte.ts';
import type { SaveOp } from '../sync/saveQueue.ts';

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
