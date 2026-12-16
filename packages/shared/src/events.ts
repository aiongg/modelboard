import { z } from 'zod';
import { Agent } from './agent.ts';
import { AgentEntry } from './agent-entry.ts';
import { BoardItem } from './board-item.ts';
import { BoardSlot } from './board-slots.ts';
import { TaskCatchup } from './catchup.ts';
import { AgentId, EntryId, ItemId, ProjectId } from './ids.ts';
import { Project } from './project.ts';
import { FolderTree } from './project-folders.ts';
import { Ask, Task, TaskEvent } from './task.ts';

/**
 * Realtime events for one project, sent over SSE as unnamed messages whose `data` is the
 * event JSON. Deltas are live partial text and are never persisted or replayed; on reconnect a
 * client refetches the board snapshot and agent entries.
 */
export const ProjectEvent = z.discriminatedUnion('type', [
  /** An item on the project's canvas; never a task's card. */
  z.object({ type: z.literal('board.item_upserted'), item: BoardItem }),
  /** A task's card was created or changed (an item with `taskId`). Deletes are `board.item_deleted`. */
  z.object({ type: z.literal('card.upserted'), item: BoardItem }),
  z.object({ type: z.literal('board.item_deleted'), itemId: ItemId }),
  /**
   * A project was created or (re)opened as a tab. Published on the project's own id, so
   * the cross-project feeds hear of it; no browser streams a project it has not shown.
   */
  z.object({ type: z.literal('project.upserted'), project: Project }),
  z.object({ type: z.literal('agent.upserted'), agent: Agent }),
  /** A task was created or changed. A closed task has left the owner's board. */
  z.object({ type: z.literal('task.upserted'), task: Task }),
  z.object({ type: z.literal('ask.upserted'), ask: Ask }),
  /** A line was added to a task's journal. */
  z.object({ type: z.literal('task.event'), event: TaskEvent }),
  /** A task's catch-up was written, or a refresh of it started or ended. */
  z.object({ type: z.literal('task.catchup'), catchup: TaskCatchup }),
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

/** Realtime events of the owner's board, which spans every project; over SSE like project events. */
export const BoardEvent = z.discriminatedUnion('type', [
  /** The board's filled slots after a change, all of them. */
  z.object({ type: z.literal('board.slots'), slots: z.array(BoardSlot) }),
  /** The owner's project folders after a change, all of them. */
  z.object({ type: z.literal('project_folders.tree'), tree: FolderTree }),
  /** An MCP server was set or deleted; refetch the list. `projectId` is always null: a server's scope is no longer one project. */
  z.object({ type: z.literal('mcp_servers.changed'), projectId: ProjectId.nullable() }),
  /** This computer's settings changed (the owner, or the automatic account); refetch them. */
  z.object({ type: z.literal('settings.changed') }),
]);
export type BoardEvent = z.infer<typeof BoardEvent>;

/** Heartbeat interval of the SSE stream; a comment line keeps proxies from closing it. */
export const SSE_HEARTBEAT_MS = 20_000;
