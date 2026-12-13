import {
  AGENT_TITLE_MAX,
  AgentId,
  defaultItemSize,
  HandoffData,
  newTaskEventId,
  ORIGIN_ANCHOR,
  placeInRowRightOf,
  TASK_JOURNAL_PAGE,
  taskKey,
} from '@modelboard/shared';
import type {
  Actor,
  Agent,
  BoardItem,
  BoardSlot,
  MessageSource,
  ProjectEvent,
  ProjectId,
  StartTaskSessionInput,
  Task,
  TaskEvent,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import { buildAgent } from '../domain/agent.ts';
import { buildAgentItem, nextZ } from '../domain/board-item.ts';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { Repositories } from '../domain/ports.ts';
import { composeTaskPacket } from '../domain/task-packet.ts';
import type { PacketCard, PacketMessage, TaskRef } from '../domain/task-packet.ts';
import { resolveDefaultAccount } from './agents.ts';
import { kindHandler } from './board-kinds.ts';
import type { CoreDeps } from './deps.ts';

const isSession = (actor: Actor): actor is AgentId => AgentId.safeParse(actor).success;

/** Sub-tasks agents may start in one tree without the owner (design §4.5). */
export const STARTED_PER_TREE_MAX = 50;

/** An agent's start would pass `STARTED_PER_TREE_MAX`. */
export class SessionLimitError extends InvalidInputError {
  constructor() {
    super(
      `${String(STARTED_PER_TREE_MAX)} tasks of this tree have started already; ask the owner ` +
        '(kind approval) to start more',
    );
    this.name = 'SessionLimitError';
  }
}

/** A session that is doing something; a new one must not start beside it, only supersede an idle or failed one. */
const BUSY: ReadonlySet<string> = new Set(['running', 'queued', 'awaiting_permission']);

/**
 * The tree a task counts in for the start budget: the top of its requester-or-parent chain;
 * a tree a chat made counts as that chat's, so a chat's top-level tasks share one budget.
 */
const budgetKey = (byId: ReadonlyMap<TaskId, Task>, id: TaskId): string => {
  let task = byId.get(id);
  for (let depth = 0; task && depth < 1_000; depth++) {
    const up = task.requesterId ?? task.parentId;
    const next = up === null ? undefined : byId.get(up);
    if (!next) break;
    task = next;
  }
  if (!task) return id;
  return task.requesterId === null && isSession(task.createdBy)
    ? `chat:${task.createdBy}`
    : task.id;
};

/** Throws when an agent's start of a task's first session would pass the tree's budget. */
const checkBudget = async (r: Repositories, task: Task, actor: Actor): Promise<void> => {
  if (!isSession(actor)) return;
  const tasks = await r.tasks.listByProject(task.projectId, 'all');
  const sessions = await r.agents.listByTasks(tasks.map((t) => t.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const key = budgetKey(byId, task.id);
  const started = new Set(sessions.flatMap((s) => (s.taskId ? [s.taskId] : [])));
  let count = 0;
  // The top of the tree is not one of its sub-tasks.
  for (const id of started) if (id !== key && budgetKey(byId, id) === key) count++;
  if (count >= STARTED_PER_TREE_MAX) throw new SessionLimitError();
};

/**
 * Whether a session may start beside the task's sessions: as a handoff from the latest, or
 * when the latest is idle or failed (the new one supersedes it). Throws otherwise.
 */
const checkStart = (
  id: TaskId,
  sessions: readonly Agent[],
  handoffFrom: AgentId | undefined,
): Agent | undefined => {
  const latest = latestSession(sessions);
  if (handoffFrom !== undefined) {
    if (latest?.id !== handoffFrom) {
      throw new InvalidInputError('A handoff comes from the task’s latest session');
    }
    return latest;
  }
  // One that has not had a turn yet is starting: its first message is on the way.
  const starting = latest?.turnStartedAt === null && latest.lastActivityAt === null;
  if (latest && (BUSY.has(latest.status) || starting)) {
    throw new ConflictError('task', id, 'its session is working; send it a message');
  }
  return undefined;
};

/** The newest of the task's sessions: the one messages to the task go to. */
export const latestSession = (sessions: readonly Agent[]): Agent | undefined =>
  sessions.reduce<Agent | undefined>(
    (last, s) => (last === undefined || s.createdAt > last.createdAt ? s : last),
    undefined,
  );

/** Who the first message of a session comes from: the owner's start, or the starting session. */
const sourceOf = (actor: Actor): MessageSource => (isSession(actor) ? { agentId: actor } : 'user');

export interface StartedSession {
  agent: Agent;
  item: BoardItem;
  created: boolean;
  /** The first message, for the caller to send to the agent host. */
  message: { messageId: StartTaskSessionInput['messageId']; text: string; source: MessageSource };
}

export const makeTaskSessionUseCases = ({
  repos,
  tx,
  clock,
  events,
  boardEvents,
  accounts,
}: CoreDeps) => {
  /** Project keys by id, read once for all the tasks given. */
  const keysOf = async (tasks: readonly Task[]): Promise<Map<ProjectId, string>> => {
    const ids = [...new Set(tasks.map((t) => t.projectId))];
    const projects = await Promise.all(ids.map((id) => repos.projects.findById(id)));
    return new Map(projects.flatMap((p) => (p ? [[p.id, p.key] as const] : [])));
  };

  const refOf = (keys: ReadonlyMap<ProjectId, string>, task: Task): TaskRef => ({
    key: taskKey(keys.get(task.projectId) ?? '?', task.number),
    title: task.title,
    lifecycle: task.lifecycle,
    state: task.state,
    stall: task.stall,
  });

  /**
   * The task packet as Markdown. For a new session it adds the answers and messages since the
   * previous session started, the last handoff, and `note`.
   */
  const packet = async (
    id: TaskId,
    forNewSession: boolean,
    note: string | null = null,
    /** The session the packet is for, when it exists already. */
    forSession?: AgentId,
  ): Promise<string> => {
    const [task, cards, asks, children, dependencies, sessions, journal] = await Promise.all([
      repos.tasks.findById(id),
      repos.items.listByTasks([id]),
      repos.asks.listByTasks([id], false),
      repos.tasks.listChildren([id]),
      repos.taskDependencies.listByTasks([id]),
      repos.agents.listByTasks([id]),
      forNewSession ? repos.taskEvents.listByTask(id, TASK_JOURNAL_PAGE) : Promise.resolve([]),
    ]);
    if (!task) throw new NotFoundError('task', id);
    const related = await repos.tasks.findByIds([
      ...new Set([
        ...dependencies.map((d) => d.dependsOnId),
        ...(task.parentId ? [task.parentId] : []),
        ...(task.requesterId ? [task.requesterId] : []),
      ]),
    ]);
    const keys = await keysOf([task, ...related, ...children]);
    const byId = new Map(related.map((t) => [t.id, t]));
    const brief = cards.find((c) => c.kind === 'note');
    const superseded = new Set(cards.flatMap((c) => (c.supersedesId ? [c.supersedesId] : [])));
    const view = { agents: new Map<AgentId, Agent>() };
    const packetCards: PacketCard[] = cards
      .filter((c) => c !== brief)
      .map((c) => {
        const handler = kindHandler(c.kind);
        return {
          id: c.id,
          kind: c.kind,
          title: handler.title(c, view),
          summary: handler.summary(c, view),
          pinned: c.pinned,
          superseded: superseded.has(c.id),
        };
      });
    const previous = latestSession(sessions.filter((s) => s.id !== forSession));
    const after = (at: Timestamp | null): boolean =>
      at !== null && (previous === undefined || at > previous.createdAt);
    const handoffCard = [...cards].reverse().find((c) => c.kind === 'handoff');
    const messages: PacketMessage[] = journal
      .filter((e: TaskEvent) => e.type === 'message_received' && after(e.at))
      .map((e) => ({
        at: e.at,
        from: typeof e.payload['from'] === 'string' ? e.payload['from'] : String(e.actor),
        text: typeof e.payload['text'] === 'string' ? e.payload['text'] : '',
      }));
    const parent = task.parentId ? byId.get(task.parentId) : undefined;
    const requester = task.requesterId ? byId.get(task.requesterId) : undefined;
    return composeTaskPacket(
      {
        task,
        key: taskKey(keys.get(task.projectId) ?? '?', task.number),
        brief: brief?.kind === 'note' ? brief.data.text : null,
        briefAuthor: brief?.sourceSessionId ?? null,
        parent: parent ? refOf(keys, parent) : null,
        requester: requester ? refOf(keys, requester) : null,
        cards: packetCards,
        asks,
        children: children.map((c) => refOf(keys, c)),
        dependsOn: dependencies.flatMap((d) => {
          const t = byId.get(d.dependsOnId);
          return t ? [refOf(keys, t)] : [];
        }),
        since: previous ? { answers: asks.filter((a) => after(a.answeredAt)), messages } : null,
        handoff:
          handoffCard?.kind === 'handoff'
            ? {
                ...HandoffData.parse(handoffCard.data),
                author: handoffCard.sourceSessionId,
                cardId: handoffCard.id,
              }
            : null,
        note,
      },
      forNewSession,
    );
  };

  return {
    packet,

    /** The task's sessions, oldest first. */
    sessionsOf: async (id: TaskId): Promise<Agent[]> =>
      (await repos.agents.listByTasks([id])).sort((a, b) =>
        a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
      ),

    /**
     * Starts a session on the task: the agent (with `taskId` and `role`) and its window, and the
     * first message, which the caller sends. A task has one live session, so a task with
     * sessions takes a new one only as a handoff from its latest. Idempotent on `sessionId`.
     * `defaults` are used where the input leaves model, effort or account out, before the
     * handoff source's and the settings'.
     */
    startSession: async (
      id: TaskId,
      input: StartTaskSessionInput,
      actor: Actor,
      defaults: Partial<Pick<Agent, 'model' | 'effort' | 'account'>> = {},
    ): Promise<StartedSession> => {
      const [task, existing, sessions, settings] = await Promise.all([
        repos.tasks.findById(id),
        repos.agents.findById(input.sessionId),
        repos.agents.listByTasks([id]),
        repos.settings.get(),
      ]);
      if (!task) throw new NotFoundError('task', id);
      const note = input.note ?? null;
      if (existing) {
        if (existing.taskId !== id) {
          throw new ConflictError('agent', input.sessionId, 'id already used');
        }
        const window = await repos.items.findByAgent(existing.id);
        if (!window) throw new NotFoundError('item', input.itemId);
        return {
          agent: existing,
          item: window.item,
          created: false,
          message: {
            messageId: input.messageId,
            text: await packet(id, true, note, existing.id),
            source: sourceOf(actor),
          },
        };
      }
      if (task.lifecycle !== 'open') throw new InvalidInputError(`Task ${id} is closed`);
      const from = checkStart(id, sessions, input.handoffFrom);
      // Composed before anything is stored, so it reads what came before this session.
      const text = await packet(id, true, note);
      const model = input.model ?? defaults.model ?? from?.model ?? settings.defaultModel;
      const effort = input.effort ?? defaults.effort ?? from?.effort ?? settings.defaultEffort;
      const account =
        input.account ??
        defaults.account ??
        from?.account ??
        (await resolveDefaultAccount(settings, accounts));
      const anchorAgent = from?.id ?? (isSession(actor) ? actor : undefined);

      const { agent, item, out } = await tx.run(async (r) => {
        const out: [ProjectId, ProjectEvent][] = [];
        const [project, board, items, taken] = await Promise.all([
          r.projects.findById(task.projectId),
          r.boards.findByProject(task.projectId),
          r.items.listByProject(task.projectId),
          r.items.findById(input.itemId),
        ]);
        if (!project || !board) throw new NotFoundError('project', task.projectId);
        if (taken) throw new ConflictError('item', input.itemId, 'id already used');
        // Again inside the transaction: a concurrent start may have won.
        const current = await r.agents.listByTasks([id]);
        checkStart(id, current, input.handoffFrom);
        if (current.length === 0) await checkBudget(r, task, actor);
        const now = clock.now();
        const key = taskKey(project.key, task.number);
        const agent = buildAgent(
          {
            id: input.sessionId,
            projectId: task.projectId,
            title: `${key} ${task.title}`.slice(0, AGENT_TITLE_MAX),
            model,
            effort,
            account,
            parentAgentId: from?.id ?? (isSession(actor) ? actor : null),
            taskId: id,
            role: input.role ?? from?.role ?? null,
          },
          now,
        );
        const anchor = items.find((i) => i.kind === 'agent' && i.data.agentId === anchorAgent);
        const [rect] = placeInRowRightOf(
          anchor ?? ORIGIN_ANCHOR,
          [defaultItemSize('agent', settings.windowSize)],
          items,
        );
        if (!rect) throw new Error('placement returned no rect');
        const maxZ = items.reduce<number | null>((max, i) => Math.max(max ?? i.z, i.z), null);
        const item = buildAgentItem(board.id, input.itemId, agent.id, rect, nextZ(maxZ), now);
        await r.agents.insert(agent);
        await r.items.insert(item);
        const event: TaskEvent = {
          id: newTaskEventId(),
          taskId: id,
          at: now,
          actor,
          type: 'session_started',
          payload: {
            sessionId: agent.id,
            role: agent.role,
            ...(from && { handoffFrom: from.id }),
          },
        };
        await r.taskEvents.insert(event);
        out.push(
          [task.projectId, { type: 'agent.upserted', agent }],
          [task.projectId, { type: 'board.item_upserted', item }],
          [task.projectId, { type: 'task.event', event }],
        );
        return { agent, item, out };
      });
      for (const [projectId, event] of out) events.publish(projectId, event);
      return {
        agent,
        item,
        created: true,
        message: { messageId: input.messageId, text, source: sourceOf(actor) },
      };
    },

    /**
     * Makes a chat the first session of `taskId` (`task_create` with `adopt`, or the owner's
     * "Make a task"). The task must have no session yet; adopting again changes nothing.
     */
    adopt: async (
      agentId: AgentId,
      id: TaskId,
      role: string | null,
      actor: Actor = agentId,
    ): Promise<Agent> => {
      const { agent, out, slots } = await tx.run(async (r: Repositories) => {
        const [agent, task, sessions] = await Promise.all([
          r.agents.findById(agentId),
          r.tasks.findById(id),
          r.agents.listByTasks([id]),
        ]);
        if (!agent) throw new NotFoundError('agent', agentId);
        if (!task) throw new NotFoundError('task', id);
        if (agent.taskId === id) return { agent, out: [], slots: null };
        if (agent.taskId !== null) {
          throw new ConflictError('agent', agentId, 'it is a session of another task');
        }
        if (agent.projectId !== task.projectId) {
          throw new InvalidInputError('A chat joins a task of its own project');
        }
        if (sessions.length > 0) throw new ConflictError('task', id, 'it has a session already');
        const now = clock.now();
        await r.agents.setTask(agentId, id, role, now);
        const updated: Agent = { ...agent, taskId: id, role, updatedAt: now };
        const event: TaskEvent = {
          id: newTaskEventId(),
          taskId: id,
          at: now,
          actor,
          type: 'session_started',
          payload: { sessionId: agentId, role, adopted: true },
        };
        await r.taskEvents.insert(event);
        const out: [ProjectId, ProjectEvent][] = [
          [task.projectId, { type: 'agent.upserted', agent: updated }],
          [task.projectId, { type: 'task.event', event }],
        ];
        // The chat's board tile becomes the task's: the chat row is gone from the feed.
        const current = await r.boardSlots.list();
        let slots: BoardSlot[] | null = null;
        if (
          current.some(
            (s) => s.ref.kind === 'chat' && s.ref.id === agentId && s.ref.machine === null,
          )
        ) {
          const hasTask = current.some(
            (s) => s.ref.kind === 'task' && s.ref.id === id && s.ref.machine === null,
          );
          slots = current.flatMap((s): BoardSlot[] => {
            if (s.ref.kind !== 'chat' || s.ref.id !== agentId || s.ref.machine !== null) return [s];
            return hasTask ? [] : [{ index: s.index, ref: { kind: 'task', id, machine: null } }];
          });
          await r.boardSlots.replaceAll(slots);
        }
        return { agent: updated, out, slots };
      });
      for (const [projectId, event] of out) events.publish(projectId, event);
      if (slots) boardEvents.publishBoard({ type: 'board.slots', slots });
      return agent;
    },
  };
};

export type TaskSessionUseCases = ReturnType<typeof makeTaskSessionUseCases>;
