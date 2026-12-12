import { z } from 'zod';
import { Agent } from './agent.ts';
import { AgentEntry } from './agent-entry.ts';
import { BoardItem } from './board-item.ts';
import { AgentId, EntryId, ItemId } from './ids.ts';
import { Workspace } from './workspace.ts';

/**
 * Realtime events for one workspace, sent over SSE as unnamed messages whose `data` is the
 * event JSON. Deltas are live partial text and are never persisted or replayed; on reconnect a
 * client refetches the board snapshot and agent entries.
 */
export const WorkspaceEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('board.item_upserted'), item: BoardItem }),
  z.object({ type: z.literal('board.item_deleted'), itemId: ItemId }),
  /**
   * A workspace was created or (re)opened as a tab. Published on the workspace's own id, so
   * the cross-workspace feeds hear of it; no browser streams a workspace it has not shown.
   */
  z.object({ type: z.literal('workspace.upserted'), workspace: Workspace }),
  z.object({ type: z.literal('agent.upserted'), agent: Agent }),
  z.object({ type: z.literal('agent.entry'), entry: AgentEntry }),
  /**
   * A turn ended and the worker matched its live entries to the session file: these are their
   * final seqs (ids and numbers only).
   */
  z.object({
    type: z.literal('agent.rekeyed'),
    agentId: AgentId,
    seqs: z.array(z.object({ id: EntryId, seq: z.number().int().positive() })),
  }),
  z.object({
    type: z.literal('agent.delta'),
    agentId: AgentId,
    entryId: EntryId,
    kind: z.enum(['text', 'thinking']),
    /** The next chunk, appended to the text streamed so far for `entryId`. */
    text: z.string(),
  }),
]);
export type WorkspaceEvent = z.infer<typeof WorkspaceEvent>;
export type WorkspaceEventType = WorkspaceEvent['type'];

/** Heartbeat interval of the SSE stream; a comment line keeps proxies from closing it. */
export const SSE_HEARTBEAT_MS = 20_000;
