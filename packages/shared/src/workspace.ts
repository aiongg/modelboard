import { z } from 'zod';
import { WorkspaceId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const PATH_MAX = 4096;
export const AbsolutePath = z.string().min(1).max(PATH_MAX).startsWith('/');

/** A folder on the box with exactly one board. Workspaces persist; `open` only controls the tab. */
export const Workspace = z.object({
  id: WorkspaceId,
  /** Absolute real path (symlinks resolved); the workspace's identity. */
  path: AbsolutePath,
  open: z.boolean(),
  /** Tab position among open workspaces; null when closed. */
  tabIndex: z.number().int().min(0).nullable(),
  createdAt: Timestamp,
  lastOpenedAt: Timestamp,
});
export type Workspace = z.infer<typeof Workspace>;
