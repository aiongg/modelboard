import { z } from 'zod';
import { Agent } from './agent.ts';
import { AgentEntry } from './agent-entry.ts';
import { BoardItem } from './board-item.ts';
import { AgentId, EntryId, ItemId } from './ids.ts';
import { Project } from './project.ts';

/**
 * Realtime events for one project, sent over SSE as unnamed messages whose `data` is the
 * event JSON. Deltas are live partial text and are never persisted or replayed; on reconnect a
 * client refetches the board snapshot and agent entries.
 */
export const ProjectEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('board.item_upserted'), item: BoardItem }),
  z.object({ type: z.literal('board.item_deleted'), itemId: ItemId }),
  /**
   * A project was created or (re)opened as a tab. Published on the project's own id, so
   * the cross-project feeds hear of it; no browser streams a project it has not shown.
   */
  z.object({ type: z.literal('project.upserted'), project: Project }),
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
export type ProjectEvent = z.infer<typeof ProjectEvent>;
export type ProjectEventType = ProjectEvent['type'];

/** Heartbeat interval of the SSE stream; a comment line keeps proxies from closing it. */
export const SSE_HEARTBEAT_MS = 20_000;
