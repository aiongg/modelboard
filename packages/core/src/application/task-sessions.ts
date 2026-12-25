import {
  AGENT_TITLE_MAX,
  AgentId,
  DEFAULT_AGENT_TITLE,
  DEFAULT_TASK_TITLES,
  HandoffData,
  liveSessionOf,
  partTitle,
  newTaskEventId,
  TASK_JOURNAL_PAGE,
  TASK_TITLE_MAX,
  taskKey,
} from '@modelboard/shared';
import type {
  Actor,
  Agent,
  BoardSlot,
  MessageSource,
  Project,
  Settings,
  ProjectEvent,
  ProjectId,
  StartTaskSessionInput,
  Task,
  TaskEvent,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import { buildAgent } from '../domain/agent.ts';
import { ConflictError, InvalidInputError, NotFoundError } from '../domain/errors.ts';
import type { Repositories, TranscriptReader } from '../domain/ports.ts';
import { composeTaskPacket } from '../domain/task-packet.ts';
import type { PacketCard, PacketMessage, TaskRef } from '../domain/task-packet.ts';
import { makeAccountSwitch } from './account-switch.ts';
import { readOwnerTalk } from './owner-talk.ts';
import { machineAutoAccount, resolveDefaultAccount } from './agents.ts';

/** New chats in the project take the automatic account: this computer's, or its machine's once known. */
const automatic = (settings: Settings, project: Project): boolean =>
  project.machineId === null
    ? settings.autoAccount
    : machineAutoAccount(settings, project.machineId) !== undefined;
import { kindHandler } from './board-kinds.ts';
import type { CoreDeps } from './deps.ts';

const isSession = (actor: Actor): actor is AgentId => AgentId.safeParse(actor).success;

/** Sub-tasks agents may start in one tree in any rolling hour without the owner (design §4.5). */
export const STARTS_PER_TREE_PER_HOUR = 60;

const HOUR_MS = 60 * 60 * 1000;

/** An agent's start would pass `STARTS_PER_TREE_PER_HOUR`. */
export class SessionLimitError extends InvalidInputError {
  /** Minutes until the oldest start in the window leaves it and a slot frees. */
  readonly retryInMinutes: number;

  constructor(retryInMs = HOUR_MS) {
    super(
      `${String(STARTS_PER_TREE_PER_HOUR)} tasks of this tree started in the last hour, ` +
        'the most agents may start in an hour',
    );
    this.name = 'SessionLimitError';
    this.retryInMinutes = Math.max(1, Math.ceil(retryInMs / 60_000));
  }
}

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

/** Throws when an agent's start of a task's first session would pass the tree's hourly rate. */
const checkBudget = async (
  r: Repositories,
  task: Task,
  actor: Actor,
  now: Timestamp,
): Promise<void> => {
  if (!isSession(actor)) return;
  const tasks = await r.tasks.listByProject(task.projectId, 'all');
  const sessions = await r.agents.listByTasks(tasks.map((t) => t.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const key = budgetKey(byId, task.id);
  // A task's start is the creation of its first session.
  const firstStart = new Map<TaskId, number>();
  for (const s of sessions) {
    if (!s.taskId) continue;
    const at = Date.parse(s.createdAt);
    const seen = firstStart.get(s.taskId);
    if (seen === undefined || at < seen) firstStart.set(s.taskId, at);
  }
  const since = Date.parse(now) - HOUR_MS;
  const starts: number[] = [];
  // The top of the tree is not one of its sub-tasks.
  for (const [id, at] of firstStart) {
    if (id !== key && at > since && budgetKey(byId, id) === key) starts.push(at);
  }
  if (starts.length >= STARTS_PER_TREE_PER_HOUR) {
    // A slot frees when the oldest start beyond the newest `limit - 1` leaves the window.
    starts.sort((a, b) => a - b);
    const blocking = starts[starts.length - STARTS_PER_TREE_PER_HOUR] ?? starts[0] ?? since;
    throw new SessionLimitError(blocking + HOUR_MS - Date.parse(now));
  }
};

/**
 * The chat a handoff continues: an open session of the task. Its handoff closes it, so it hands
 * off once. Throws otherwise.
 */
const checkHandoff = (sessions: readonly Agent[], handoffFrom: AgentId): Agent => {
  const from = sessions.find((s) => s.id === handoffFrom);
  if (!from) throw new InvalidInputError('A handoff comes from a session of the task');
  if (from.closedAt !== null) {
    throw new InvalidInputError('That session handed off already or was closed');
  }
  return from;
};

/**
 * The task's live session (`liveSessionOf`): the one messages to the task go to when no chat of
 * the task is theirs (`chatFor`).
 */
export const latestSession = (sessions: readonly Agent[]): Agent | undefined =>
  liveSessionOf(sessions);

/**
 * Where chat `id` went on among the task's `sessions`: itself, or once a handoff closed it the
 * chat that continued it (the one it is the `parentAgentId` of), followed to the last. Undefined
 * when `id` is not one of them.
 */
export const continuationOf = (sessions: readonly Agent[], id: AgentId): Agent | undefined => {
  let chat = sessions.find((s) => s.id === id);
  const seen = new Set<AgentId>();
  for (;;) {
    if (chat === undefined || chat.closedAt === null || seen.has(chat.id)) return chat;
    seen.add(chat.id);
    const from = chat.id;
    const next = sessions
      .filter((s) => s.parentAgentId === from)
      .reduce<Agent | undefined>(
        (last, s) => (last && last.createdAt >= s.createdAt ? last : s),
        undefined,
      );
    if (!next) return chat;
    chat = next;
  }
};

/** How far back in a task's journal an exchange of `task_message`s counts. */
const EXCHANGE_LINES = 500;

/**
 * A new chat's title: a handoff's continues its source's; a chat the owner starts with a message
 * is titled from that message by the host; else the task's title.
 */
const chatTitle = (task: Task, from: Agent | undefined, ownerMessage: boolean): string => {
  if (from && from.title !== DEFAULT_AGENT_TITLE) return partTitle(from.title);
  if (ownerMessage) return DEFAULT_AGENT_TITLE;
  return task.title.slice(0, AGENT_TITLE_MAX);
};

/** Who the first message of a session comes from: the owner's start, or the starting session. */
const sourceOf = (actor: Actor): MessageSource => (isSession(actor) ? { agentId: actor } : 'user');

export interface StartedSession {
  agent: Agent;
  created: boolean;
  /**
   * The first message, for the caller to send to the agent host. `titleText` '': the host titles
   * the chat from the owner's message that follows, not from the packet.
   */
  message: {
    messageId: StartTaskSessionInput['messageId'];
    text: string;
    source: MessageSource;
    titleText?: string;
  };
}

/** Project keys by id, read once for all the tasks given. */
const keysOf = async (
  repos: Repositories,
  tasks: readonly Task[],
): Promise<Map<ProjectId, string>> => {
  const ids = [...new Set(tasks.map((t) => t.projectId))];
  const projects = await Promise.all(ids.map((id) => repos.projects.findById(id)));
  return new Map(projects.flatMap((p) => (p ? [[p.id, p.taskKey] as const] : [])));
};

const refOf = (keys: ReadonlyMap<ProjectId, string>, task: Task): TaskRef => ({
  key: taskKey(keys.get(task.projectId) ?? '?', task),
  title: task.title,
  lifecycle: task.lifecycle,
  state: task.state,
  stall: task.stall,
});

/**
 * The task packet as Markdown, with the last handoff (for a new session, that of the session it
 * continues, by `handoffFrom`). For a new session it adds the answers since the previous session
 * started, the messages that session did not take in, and `note`. With `transcripts`, a session
 * that continues another also gets the end of the owner's conversation.
 */
export const taskPacket = async (
  repos: Repositories,
  id: TaskId,
  forNewSession: boolean,
  note: string | null = null,
  /** The session the packet is for, when it exists already. */
  forSession?: AgentId,
  handoffFrom?: AgentId,
  transcripts?: Pick<TranscriptReader, 'listRecent'>,
): Promise<string> => {
  const [task, cards, asks, children, dependencies, sessions, journal, handoffCount, catchup] =
    await Promise.all([
      repos.tasks.findById(id),
      repos.items.listByTasks([id]),
      repos.asks.listByTasks([id], false),
      repos.tasks.listChildren([id]),
      repos.taskDependencies.listByTasks([id]),
      repos.agents.listByTasks([id]),
      // Also for task_get: the latest handoff is a journal line.
      repos.taskEvents.listByTask(id, TASK_JOURNAL_PAGE),
      repos.taskEvents.countHandoffs(id),
      repos.taskCatchups.find(id),
    ]);
  if (!task) throw new NotFoundError('task', id);
  const related = await repos.tasks.findByIds([
    ...new Set([
      ...dependencies.map((d) => d.dependsOnId),
      ...(task.parentId ? [task.parentId] : []),
      ...(task.requesterId ? [task.requesterId] : []),
    ]),
  ]);
  const keys = await keysOf(repos, [task, ...related, ...children]);
  const byId = new Map(related.map((t) => [t.id, t]));
  const brief = cards.find((c) => c.kind === 'note');
  const superseded = new Set(cards.flatMap((c) => (c.supersedesId ? [c.supersedesId] : [])));
  const packetCards: PacketCard[] = cards
    .filter((c) => c !== brief)
    .map((c) => {
      const handler = kindHandler(c.kind);
      return {
        id: c.id,
        kind: c.kind,
        title: handler.title(c),
        summary: handler.summary(c),
        pinned: c.pinned,
        superseded: superseded.has(c.id),
      };
    });
  // The chat this one continues, else the newest before it: what came after is new to this one.
  const own = sessions.find((s) => s.id === forSession);
  const previous =
    sessions.find((s) => s.id === handoffFrom) ??
    sessions
      .filter((s) => s.id !== forSession && (own === undefined || s.createdAt < own.createdAt))
      .reduce<Agent | undefined>(
        (last, s) => (last && last.createdAt >= s.createdAt ? last : s),
        undefined,
      );
  const after = (at: Timestamp | null): boolean =>
    at !== null && (previous === undefined || at > previous.createdAt);
  // A handoff is a journal line; tasks that handed off before keep their handoff cards.
  const handoffLine = [...journal]
    .reverse()
    .find(
      (e) =>
        e.type === 'session_ended' &&
        (handoffFrom === undefined || e.actor === handoffFrom) &&
        HandoffData.safeParse(e.payload).success,
    );
  const handoffCard = [...cards]
    .reverse()
    .find(
      (c) =>
        c.kind === 'handoff' && (handoffFrom === undefined || c.sourceSessionId === handoffFrom),
    );
  // The latest messages an agent sent the previous session, or the one the packet is for, may be
  // held for the session that reads the packet, which gets them after it (`HandoffGuard`).
  const heldFrom = new Map<string, number>();
  const holding = [previous?.id, forSession].filter((s) => s !== undefined);
  const held = await Promise.all(holding.map((s) => repos.handoffGuards.listHeld(s)));
  for (const { source } of held.flat()) {
    if (source === 'user' || !('agentId' in source)) continue;
    heldFrom.set(source.agentId, (heldFrom.get(source.agentId) ?? 0) + 1);
  }
  const heldLines = new Set(
    journal.toReversed().filter((e) => {
      const left = heldFrom.get(e.actor) ?? 0;
      if (e.type !== 'message_received' || left === 0) return false;
      heldFrom.set(e.actor, left - 1);
      return true;
    }),
  );
  // A session that handed off had taken in what came before its last turn. One that ended
  // without a handoff may have left any of its messages undone.
  const tookIn =
    previous !== undefined && handoffLine?.actor === previous.id ? previous.turnStartedAt : null;
  const received = journal.filter(
    (e: TaskEvent) => e.type === 'message_received' && after(e.at) && !heldLines.has(e),
  );
  const fresh = received.filter((e) => tookIn === null || e.at > tookIn);
  const messages: PacketMessage[] = fresh.map((e) => ({
    at: e.at,
    from: typeof e.payload['from'] === 'string' ? e.payload['from'] : String(e.actor),
    text: typeof e.payload['text'] === 'string' ? e.payload['text'] : '',
  }));
  const parent = task.parentId ? byId.get(task.parentId) : undefined;
  const requester = task.requesterId ? byId.get(task.requesterId) : undefined;
  return composeTaskPacket(
    {
      task,
      key: taskKey(keys.get(task.projectId) ?? '?', task),
      brief: brief?.kind === 'note' ? brief.data.text : null,
      briefId: brief?.id ?? null,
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
      since: previous
        ? {
            answers: asks.filter((a) => after(a.answeredAt)),
            messages,
            handled: received.length - fresh.length,
            previousSession: previous.id,
          }
        : null,
      handoff: handoffLine
        ? {
            ...HandoffData.parse(handoffLine.payload),
            author: AgentId.safeParse(handoffLine.actor).success ? handoffLine.actor : null,
            cardId: handoffLine.id,
          }
        : handoffCard?.kind === 'handoff'
          ? {
              ...HandoffData.parse(handoffCard.data),
              author: handoffCard.sourceSessionId,
              cardId: handoffCard.id,
            }
          : null,
      // The one shown is not an earlier one.
      earlierHandoffs: Math.max(0, handoffCount - (handoffLine ? 1 : 0)),
      talk:
        transcripts !== undefined && forNewSession && handoffFrom !== undefined && previous
          ? await readOwnerTalk(transcripts, sessions, previous)
          : [],
      note,
      catchup: catchup?.text ?? '',
    },
    forNewSession,
  );
};

export const makeTaskSessionUseCases = ({
  repos,
  tx,
  clock,
  events,
  boardEvents,
  accounts,
  quota,
  transcripts,
}: CoreDeps) => {
  const packet = (
    id: TaskId,
    forNewSession: boolean,
    note: string | null = null,
    forSession?: AgentId,
    handoffFrom?: AgentId,
  ): Promise<string> =>
    taskPacket(repos, id, forNewSession, note, forSession, handoffFrom, transcripts);

  /**
   * The chat a message to task `id` goes to: `preferred` (the chat that created the sub-task,
   * asked, or took part in the exchange) or the chat that continued it. A closed one is not
   * picked while another chat of the task is open: the newest open chat (`latestSession`) hears
   * it instead. When the task has no open chat, the closed one is reopened. When `preferred` is
   * null or not a chat of the task, it is the newest open chat, else the newest. Undefined when
   * the task has no session.
   */
  const chatFor = async (id: TaskId, preferred: AgentId | null): Promise<Agent | undefined> => {
    const sessions = await repos.agents.listByTasks([id]);
    const chat =
      (preferred === null ? undefined : continuationOf(sessions, preferred)) ??
      latestSession(sessions);
    if (chat === undefined) return undefined;
    if (chat.closedAt === null) return chat;
    const reopened = await tx.run(async (r: Repositories) => {
      const all = await r.agents.listByTasks([id]);
      const current = continuationOf(all, chat.id);
      if (!current) return undefined;
      if (current.closedAt === null) return { agent: current, changed: false };
      const open = latestSession(all);
      if (open?.closedAt === null) return { agent: open, changed: false };
      const now = clock.now();
      await r.agents.setClosed(current.id, null, now);
      return { agent: { ...current, closedAt: null, updatedAt: now }, changed: true };
    });
    if (!reopened) return latestSession(await repos.agents.listByTasks([id]));
    if (reopened.changed) {
      events.publish(reopened.agent.projectId, { type: 'agent.upserted', agent: reopened.agent });
    }
    return reopened.agent;
  };

  /**
   * The chat of task `to` that `from` last exchanged `task_message`s with, either way (the
   * receiving chat is in each `message_received` line as `to`); else, for a message from a
   * sub-task to its requester, the chat that created the sub-task. Null when there is none.
   */
  const replyChat = async (from: Agent, to: TaskId): Promise<AgentId | null> => {
    const [sent, received, targets, ownTask] = await Promise.all([
      repos.taskEvents.listByTask(to, EXCHANGE_LINES),
      from.taskId === null ? [] : repos.taskEvents.listByTask(from.taskId, EXCHANGE_LINES),
      repos.agents.listByTasks([to]),
      from.taskId === null ? undefined : repos.tasks.findById(from.taskId),
    ]);
    const ofTarget = new Set(targets.map((s) => s.id));
    let last: { at: Timestamp; chat: AgentId } | undefined;
    const consider = (at: Timestamp, chat: AgentId): void => {
      if (ofTarget.has(chat) && (last === undefined || at >= last.at)) last = { at, chat };
    };
    for (const line of sent) {
      const chat = AgentId.safeParse(line.payload['to']);
      if (line.type === 'message_received' && line.actor === from.id && chat.success) {
        consider(line.at, chat.data);
      }
    }
    for (const line of received) {
      if (
        line.type === 'message_received' &&
        line.payload['to'] === from.id &&
        isSession(line.actor)
      ) {
        consider(line.at, line.actor);
      }
    }
    if (last) return last.chat;
    if (ownTask?.requesterId === to && isSession(ownTask.createdBy)) return ownTask.createdBy;
    return null;
  };

  /**
   * A calling session's account, which a session it starts gets; none when the caller runs on
   * another computer than `project`, whose accounts are that machine's own, or while this
   * computer's account is chosen automatically (the caller's may be full).
   */
  const carriedAccount = async (
    account: Agent['account'] | undefined,
    actor: Actor,
    project: Project,
    settings: Settings,
  ): Promise<Agent['account'] | undefined> => {
    if (automatic(settings, project)) return undefined;
    if (account === undefined || !isSession(actor)) return account;
    const caller = await repos.agents.findById(actor);
    if (!caller || caller.projectId === project.id) return account;
    const callerProject = await repos.projects.findById(caller.projectId);
    return callerProject?.machineId === project.machineId ? account : undefined;
  };

  return {
    packet,
    chatFor,
    replyChat,
    ...makeAccountSwitch({ repos, tx, clock, events, accounts, quota }),

    /** The task's sessions, oldest first. */
    sessionsOf: async (id: TaskId): Promise<Agent[]> =>
      (await repos.agents.listByTasks([id])).sort((a, b) =>
        a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
      ),

    /**
     * Starts a chat on the task: the agent (with `taskId` and `role`) and the first message,
     * which the caller sends. A task has any number of open chats: the owner starts one at any
     * time, others only its first; a handoff continues one and closes it. Idempotent on
     * `sessionId`.
     * `defaults` are used where the input leaves model, effort or account out (after the task's
     * own, for its first session), before the handoff source's and the settings'.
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
        return {
          agent: existing,
          created: false,
          message: {
            messageId: input.messageId,
            text: await packet(id, true, note, existing.id, input.handoffFrom),
            source: sourceOf(actor),
            ...(input.message && { titleText: '' }),
          },
        };
      }
      if (task.lifecycle !== 'open') throw new InvalidInputError(`Task ${id} is closed`);
      const from =
        input.handoffFrom === undefined ? undefined : checkHandoff(sessions, input.handoffFrom);
      // Composed before anything is stored, so it reads what came before this session.
      const text = await packet(id, true, note, undefined, input.handoffFrom);
      // The task's own model and effort are for its first session; later ones follow theirs.
      const first = sessions.length === 0;
      const model =
        input.model ??
        (first ? task.sessionModel : null) ??
        defaults.model ??
        from?.model ??
        settings.defaultModel;
      const effort =
        input.effort ??
        (first ? task.sessionEffort : null) ??
        defaults.effort ??
        from?.effort ??
        settings.defaultEffort;
      const project = await repos.projects.findById(task.projectId);
      if (!project) throw new NotFoundError('project', task.projectId);
      // While the account is chosen automatically, a handoff's successor takes the current one
      // rather than its predecessor's, which may be full.
      const inherited = automatic(settings, project) ? null : from?.account;
      const account =
        input.account !== undefined
          ? input.account
          : ((await carriedAccount(defaults.account, actor, project, settings)) ??
            inherited ??
            (await resolveDefaultAccount(settings, accounts, project)));

      const { agent, out } = await tx.run(async (r) => {
        const out: [ProjectId, ProjectEvent][] = [];
        const project = await r.projects.findById(task.projectId);
        if (!project) throw new NotFoundError('project', task.projectId);
        // Again inside the transaction: a concurrent start may have won.
        const current = await r.agents.listByTasks([id]);
        if (input.handoffFrom !== undefined) checkHandoff(current, input.handoffFrom);
        // Agents and the host start a task's first chat (two may race); the owner starts any.
        else if (actor !== 'owner' && current.length > 0) {
          throw new ConflictError('task', id, 'it has a session already; send it a message');
        }
        const now = clock.now();
        if (current.length === 0) await checkBudget(r, task, actor, now);
        if (from) {
          await r.agents.setClosed(from.id, now, now);
          out.push([
            task.projectId,
            { type: 'agent.upserted', agent: { ...from, closedAt: now, updatedAt: now } },
          ]);
        }
        const agent = buildAgent(
          {
            id: input.sessionId,
            projectId: task.projectId,
            title: chatTitle(task, from, input.message !== undefined),
            model,
            effort,
            account,
            parentAgentId: from?.id ?? (isSession(actor) ? actor : null),
            taskId: id,
            role: input.role ?? from?.role ?? null,
          },
          now,
        );
        await r.agents.insert(agent);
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
          [task.projectId, { type: 'task.event', event }],
        );
        return { agent, out };
      });
      for (const [projectId, event] of out) events.publish(projectId, event);
      return {
        agent,
        created: true,
        message: {
          messageId: input.messageId,
          text,
          source: sourceOf(actor),
          ...(input.message && { titleText: '' }),
        },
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
        // A closed chat adopted (an old tab, or a close racing the adoption) is open again: a
        // session of a task is never closed.
        if (agent.closedAt !== null) await r.agents.setClosed(agentId, null, now);
        const updated: Agent = { ...agent, taskId: id, role, closedAt: null, updatedAt: now };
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
        // A chat titled before it joined (its title raced "Make a task") names the task now: the
        // host renames only a chat's task, and this chat had none then.
        if (agent.title !== DEFAULT_AGENT_TITLE && DEFAULT_TASK_TITLES.includes(task.title)) {
          const titled = await r.tasks.setTitleIfDefault(
            id,
            agent.title.slice(0, TASK_TITLE_MAX),
            now,
          );
          if (titled) out.push([task.projectId, { type: 'task.upserted', task: titled }]);
        }
        // The chat's board tile becomes the task's: the chat row is gone from the feed.
        const current = await r.boardSlots.list();
        let slots: BoardSlot[] | null = null;
        if (current.some((s) => s.ref.kind === 'chat' && s.ref.id === agentId)) {
          const hasTask = current.some((s) => s.ref.kind === 'task' && s.ref.id === id);
          slots = current.flatMap((s): BoardSlot[] => {
            if (s.ref.kind !== 'chat' || s.ref.id !== agentId) return [s];
            return hasTask ? [] : [{ ...s, ref: { kind: 'task', id } }];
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
