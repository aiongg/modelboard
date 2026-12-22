import { ConflictError, latestSession, SessionLimitError } from '@modelboard/core';
import type { Repositories, TaskSessionUseCases, TaskUseCases } from '@modelboard/core';
import {
  AgentId,
  AskId,
  newMessageId,
  PEER_HOPS_MAX,
  PEER_RATE,
  TASK_TOOL_NAMES,
  taskKey,
  waitsOnOwner,
} from '@modelboard/shared';
import type {
  Agent,
  AgentStatus,
  Ask,
  InternalMessageInput,
  MessageSource,
  ProjectEvent,
  Task,
  TaskEvent,
  TaskEventType,
  EntryId,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import { reportedTasks } from '../supervisor/task-sessions.ts';
import type { SessionOptions } from '../tools/task-binding.ts';
import { addChildEvent, hurryBatch, NO_BATCHES, takeDueBatches } from './child-batch.ts';
import type { BatchState, ChildEvent } from './child-batch.ts';

export interface TaskRouterDeps {
  repos: Pick<
    Repositories,
    'tasks' | 'asks' | 'agents' | 'projects' | 'taskDependencies' | 'taskEvents' | 'marks'
  >;
  tasks: Pick<TaskUseCases, 'escalateAsk' | 'appendJournal'>;
  taskSessions: Pick<TaskSessionUseCases, 'chatFor'>;
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
  startTaskSession: (
    taskId: TaskId,
    options: SessionOptions,
    actor: AgentId | 'system',
    defaults?: Partial<Pick<Agent, 'account'>>,
  ) => Promise<Agent>;
  /** The agent's last assistant text, if any. */
  lastReply?: (agentId: AgentId) => Promise<string | null>;
  logger: Pick<Logger, 'warn' | 'error'>;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => void;
}

const MINUTE = 60_000;
/** How long a sub-task's session stays idle with its task open before its requester hears. */
export const IDLE_NOTICE_MS = 2 * MINUTE;
/** Idle periods that began longer ago than this are not reported (a host that was away). */
const IDLE_LOOKBACK_MS = 60 * MINUTE;
const IDLE_SWEEP_MS = 30_000;
/** How much of the idle session's last message its requester reads. */
const IDLE_QUOTE_MAX = 300;
/** How much of a done sub-task's summary its line in the digest shows. */
const DONE_LINE_MAX = 160;
/** Session statuses that mean a sub-task is still being worked on. */
const WORKING: readonly AgentStatus[] = ['running', 'queued'];

/** One idle period of a session: it ends when a turn starts and `lastActivityAt` moves. */
const idleKey = (agent: Agent): string => `idle:${agent.id}@${agent.lastActivityAt ?? ''}`;

const isSession = (actor: string): actor is AgentId => AgentId.safeParse(actor).success;

/** The chat that created `task`, when a session did. */
const creatorOf = (task: Task): AgentId | null =>
  isSession(task.createdBy) ? task.createdBy : null;

/** Journal lines the router acts on. */
const ROUTED: readonly TaskEventType[] = [
  'ask_opened',
  'ask_answered',
  'ask_escalated',
  'lifecycle_changed',
];

/** How far back a starting host looks for what it missed. */
export const RECOVER_MS = 24 * 60 * 60 * 1_000;

const firstLine = (text: string): string =>
  text.split('\n').find((line) => line.trim() !== '') ?? '';

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** A message the host composed from what agents wrote, quoted as coming from `from`. */
const fromAgent = (from: AgentId, text: string, hops = 1): InternalMessageInput => ({
  messageId: newMessageId(),
  text,
  attachments: [],
  source: { agentId: from, agentSend: true, hops },
});

/** The hops of the turn a journal line came from; 0 for none recorded. */
const hopsOf = (line: TaskEvent): number => {
  const hops = line.payload['hops'];
  return typeof hops === 'number' && Number.isInteger(hops) && hops >= 0 ? hops : 0;
};

/**
 * Routes task events to the sessions that act on them (design §4.5): an ask for the requester
 * goes to the requester's chat that created the sub-task (one is started if the requester has
 * none), an answer goes to the chat that asked, and a sub-task that closed, stalled or had an
 * ask escalated wakes the chat of its requester (else its parent) that created it, with one
 * message per chat and batch. Urgent news collects for 30 s; sub-tasks closed as done wait up
 * to 10 min, unless urgent news or an ask comes first, or none of its sub-tasks is still at
 * work. A chat that handed off is followed to the one that continued
 * it; without a creator chat, the newest open chat hears it (`chatFor`). It hears the host's own
 * events and those the api forwards.
 */
export class TaskRouter {
  readonly #d: TaskRouterDeps;
  #batches: BatchState = NO_BATCHES;
  /** Sources routed already, from the journal's delivery marks and in this process. */
  readonly #seen = new Set<string>();
  /** Recent routed messages per sender and receiver, for `PEER_RATE`. */
  readonly #sent = new Map<string, number[]>();
  #closed = false;
  #timer: NodeJS.Timeout | null = null;

  constructor(deps: TaskRouterDeps) {
    this.#d = deps;
  }

  /** Starts looking for idle sub-task sessions; call after `recover`. */
  start(): void {
    this.#timer = setInterval(() => {
      void this.sweepIdle();
      void this.sweepQueued();
    }, IDLE_SWEEP_MS);
    this.#timer.unref();
  }

  close(): void {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /**
   * Tells requesters about sub-tasks left open without anything going on: the task's latest
   * session has been idle for `IDLE_NOTICE_MS` without background jobs, and the task is the
   * owner's turn (`reportedTasks`: nothing runs, waits or stalled) with no ask or sub-task of its
   * own open. Once per
   * idle period, which a new turn ends. Failures are logged.
   */
  async sweepIdle(): Promise<void> {
    if (this.#closed) return;
    const { repos, logger } = this.#d;
    try {
      const now = (this.#d.now ?? Date.now)();
      const idle = (await repos.agents.listByStatus(['idle'])).filter((a) => {
        if (a.taskId === null || a.closedAt !== null || a.backgroundJobs > 0) return false;
        if (waitsOnOwner(a)) return false;
        const ended = a.lastActivityAt === null ? NaN : Date.parse(a.lastActivityAt);
        return ended <= now - IDLE_NOTICE_MS && ended > now - IDLE_LOOKBACK_MS;
      });
      const fresh = idle.filter((a) => !this.#seen.has(idleKey(a)));
      if (fresh.length === 0) return;
      const taskIds = [...new Set(fresh.flatMap((a) => (a.taskId === null ? [] : [a.taskId])))];
      const [tasks, sessions, asks, children] = await Promise.all([
        repos.tasks.findByIds(taskIds),
        repos.agents.listByTasks(taskIds),
        repos.asks.listByTasks(taskIds, true),
        repos.tasks.listChildren(taskIds),
      ]);
      const subtasks = tasks.filter(
        (t) => t.lifecycle === 'open' && (t.requesterId ?? t.parentId) !== null,
      );
      const reported = await reportedTasks(
        repos,
        subtasks.map((t) => t.id),
      );
      // A task waiting on its own sub-tasks hears when they close.
      const waiting = new Set([
        ...asks.map((a) => a.taskId),
        ...children.flatMap((c) => (c.lifecycle === 'open' && c.parentId ? [c.parentId] : [])),
      ]);
      for (const agent of fresh) {
        const task = subtasks.find((t) => t.id === agent.taskId);
        if (!task || !reported.has(task.id) || waiting.has(task.id)) continue;
        if (task.lastTurn?.kind === 'handoff') continue;
        const own = sessions.filter((s) => s.taskId === task.id);
        if (latestSession(own)?.id !== agent.id) continue;
        const key = idleKey(agent);
        this.#seen.add(key);
        const reply = (await this.#d.lastReply?.(agent.id)) ?? null;
        const quote = reply === null ? '' : reply.replace(/\s+/g, ' ').trim();
        const detail =
          'idle without closing' +
          (quote === ''
            ? '.'
            : `. Its last message: ${quote.length > IDLE_QUOTE_MAX ? `${quote.slice(0, IDLE_QUOTE_MAX)}…` : quote}`);
        await this.#childEvent(task.id, 'idle', key, task, detail);
      }
    } catch (err) {
      logger.error({ err }, 'looking for idle sub-task sessions failed');
    }
  }

  /**
   * Starts the tasks the start budget queued (`startWhenReady`, no session, no open dependency),
   * oldest request first, each as its creator so the creator's tree budget applies. A start the
   * budget refuses stays queued. Failures are logged.
   */
  async sweepQueued(): Promise<void> {
    if (this.#closed) return;
    const { repos, logger } = this.#d;
    try {
      const queued = (await repos.tasks.listOpen())
        .filter((t) => t.startWhenReady)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0));
      for (const task of queued) {
        if ((await repos.agents.listByTasks([task.id])).length > 0) continue;
        const deps = await repos.taskDependencies.listByTasks([task.id]);
        const targets = await repos.tasks.findByIds(deps.map((d) => d.dependsOnId));
        if (targets.some((t) => t.lifecycle !== 'done')) continue;
        // An agent queued it, so an agent's start counts: the creator's, else the session of the
        // task above, never the owner's (which has no budget).
        const above = task.requesterId ?? task.parentId;
        const actor = isSession(task.createdBy)
          ? task.createdBy
          : ((above === null ? undefined : await this.#live(above))?.id ?? 'system');
        try {
          await this.#d.startTaskSession(task.id, {}, actor, await this.#accountOf(actor));
        } catch (err) {
          if (!(err instanceof ConflictError || err instanceof SessionLimitError)) throw err;
        }
      }
    } catch (err) {
      logger.error({ err }, 'starting queued tasks failed');
    }
  }

  /** Reacts to one project event; failures are logged, never thrown. */
  handle(event: ProjectEvent): void {
    if (this.#closed) return;
    void this.#route(event).catch((err: unknown) => {
      this.#d.logger.error({ err, type: event.type }, 'routing a task event failed');
    });
  }

  /**
   * Routes what the host missed while it was down: lines of the last `RECOVER_MS` and stalls
   * since then that no delivery mark names. Call once at start.
   */
  async recover(): Promise<void> {
    const since = new Date((this.#d.now ?? Date.now)() - RECOVER_MS).toISOString() as Timestamp;
    const [lines, stalled] = await Promise.all([
      this.#d.repos.taskEvents.listSince([...ROUTED, 'message_sent'], since),
      this.#d.repos.tasks.listStalledSince(since),
    ]);
    for (const line of lines) {
      if (line.type !== 'message_sent' || line.actor !== 'system') continue;
      const ids = line.payload['delivered'];
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') this.#seen.add(id);
    }
    for (const line of lines) {
      if (ROUTED.includes(line.type)) await this.#route({ type: 'task.event', event: line });
    }
    for (const task of stalled) await this.#onTask(task);
  }

  /** Marks `sourceIds` delivered to `taskId`'s session, so a restart does not route them again. */
  async #delivered(taskId: TaskId, sourceIds: readonly string[]): Promise<void> {
    await this.#d.tasks.appendJournal(taskId, 'system', 'message_sent', {
      delivered: sourceIds,
    });
  }

  async #route(event: ProjectEvent): Promise<void> {
    if (event.type === 'task.upserted') {
      await this.#onTask(event.task);
      return;
    }
    if (event.type !== 'task.event') return;
    const line = event.event;
    if (!ROUTED.includes(line.type) || this.#seen.has(line.id)) return;
    this.#seen.add(line.id);
    switch (line.type) {
      case 'ask_opened':
        if (line.payload['audience'] === 'requester') await this.#toRequester(line);
        return;
      case 'ask_answered':
        await this.#answerToAsker(line);
        return;
      case 'ask_escalated':
        await this.#childEvent(line.taskId, 'escalated', line);
        return;
      case 'lifecycle_changed': {
        const to = line.payload['to'];
        if (to !== 'done' && to !== 'dropped') return;
        // Dependents start first, so the requester's batch sees them running.
        try {
          if (to === 'done') await this.#dependencyDone(line.taskId);
        } finally {
          await this.#childEvent(line.taskId, 'closed', line);
        }
        return;
      }
      default:
        return;
    }
  }

  /**
   * A task closed as done: its dependents journal it, and each that starts when ready and has
   * no open dependency left gets a session, as its creator (so within the creator's budget).
   */
  /**
   * The account a session's task runs on: the session's own, or, once it handed off, its
   * newest open successor's (an account switch may have moved it).
   */
  async #accountOf(actor: AgentId | 'system'): Promise<Partial<Pick<Agent, 'account'>>> {
    if (actor === 'system') return {};
    const session = await this.#d.repos.agents.findById(actor);
    if (!session) return {};
    if (session.closedAt === null || session.taskId === null) return { account: session.account };
    const open = (await this.#d.repos.agents.listByTasks([session.taskId])).filter(
      (a) => a.closedAt === null,
    );
    return { account: (open.at(-1) ?? session).account };
  }

  async #dependencyDone(doneId: TaskId): Promise<void> {
    const edges = await this.#d.repos.taskDependencies.listDependents([doneId]);
    for (const { taskId } of edges) {
      await this.#d.tasks.appendJournal(taskId, 'system', 'dependency_closed', {
        dependsOnId: doneId,
      });
      const task = await this.#d.repos.tasks.findById(taskId);
      if (!task?.startWhenReady || task.lifecycle !== 'open') continue;
      const deps = await this.#d.repos.taskDependencies.listByTasks([taskId]);
      const targets = await this.#d.repos.tasks.findByIds(deps.map((d) => d.dependsOnId));
      if (targets.some((t) => t.lifecycle !== 'done')) continue;
      if ((await this.#d.repos.agents.listByTasks([taskId])).length > 0) continue;
      const actor = isSession(task.createdBy) ? task.createdBy : 'system';
      try {
        await this.#d.startTaskSession(taskId, {}, actor, await this.#accountOf(actor));
      } catch (err) {
        if (!(err instanceof ConflictError || err instanceof SessionLimitError)) throw err;
        this.#d.logger.warn({ err, taskId }, 'a task ready to start did not start');
      }
    }
  }

  /** A quiet session (`no_output`) wakes nobody: its task shows it, and the owner is notified. */
  async #onTask(task: Task): Promise<void> {
    if (task.stall === null || task.stall.reason === 'no_output') return;
    const key = `stall:${task.id}:${task.stall.at}`;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    await this.#childEvent(task.id, 'stalled', key, task);
  }

  async #keyOf(task: Task): Promise<string> {
    const project = await this.#d.repos.projects.findById(task.projectId);
    return taskKey(project?.taskKey ?? '?', task);
  }

  async #live(taskId: TaskId): Promise<Agent | undefined> {
    return latestSession(await this.#d.repos.agents.listByTasks([taskId]));
  }

  /** The chat of `taskId` a message for `preferred` goes to (`chatFor`). */
  async #chat(taskId: TaskId, preferred: AgentId | null): Promise<Agent | undefined> {
    return this.#d.taskSessions.chatFor(taskId, preferred);
  }

  async #ask(line: TaskEvent): Promise<Ask | undefined> {
    const parsed = AskId.safeParse(line.payload['askId']);
    return parsed.success ? this.#d.repos.asks.findById(parsed.data) : undefined;
  }

  async #toRequester(line: TaskEvent): Promise<void> {
    const ask = await this.#ask(line);
    if (!ask || ask.answer || ask.audience !== 'requester' || ask.sessionId === null) return;
    const task = await this.#d.repos.tasks.findById(ask.taskId);
    const requester = task?.requesterId
      ? await this.#d.repos.tasks.findById(task.requesterId)
      : undefined;
    if (!task || !requester) return;
    if (requester.lifecycle !== 'open') {
      await this.#d.tasks.escalateAsk(ask.id, 'The requesting task is closed.', 'system');
      return;
    }
    const options = ask.options.map(
      (o) => `- ${o.id}: ${o.label}${o.consequence ? ` (${o.consequence})` : ''}`,
    );
    const text = [
      `Sub-task ${await this.#keyOf(task)} "${task.title}" asks you (ask ${ask.id}, ` +
        `${ask.kind}${ask.blocking ? ', blocking: it waits for you' : ''}):`,
      '',
      ask.text,
      ...(options.length > 0 ? ['', 'Options:', ...options] : []),
      ...(ask.defaultOptionId ? [`It goes ahead with ${ask.defaultOptionId} meanwhile.`] : []),
      '',
      `Answer with ${TASK_TOOL_NAMES.askAnswer}, or pass it to the owner with ` +
        `${TASK_TOOL_NAMES.askEscalate} when the owner should decide.`,
    ].join('\n');
    const hops = hopsOf(line) + 1;
    if (hops > PEER_HOPS_MAX) {
      await this.#d.tasks.escalateAsk(
        ask.id,
        `It came at the end of a chain of ${String(PEER_HOPS_MAX)} messages between agents.`,
        'system',
      );
      return;
    }
    const live = await this.#chat(requester.id, creatorOf(task));
    if (!live) {
      try {
        await this.#d.startTaskSession(requester.id, { note: text }, ask.sessionId);
        await this.#delivered(requester.id, [line.id]);
        this.#hurry(requester.id);
        return;
      } catch (err) {
        if (err instanceof SessionLimitError) {
          await this.#d.tasks.escalateAsk(
            ask.id,
            `The requester has no open session, and none could start: ${err.message}.`,
            'system',
          );
          return;
        }
        // A concurrent start won: message its session.
        if (!(err instanceof ConflictError)) throw err;
      }
    }
    const target = live ?? (await this.#chat(requester.id, creatorOf(task)));
    if (!target) return;
    if (!this.#allow(ask.sessionId, target.id)) {
      await this.#d.tasks.escalateAsk(ask.id, 'The requester gets too many messages.', 'system');
      return;
    }
    await this.#d.sendMessage(target.id, fromAgent(ask.sessionId, text, hops));
    await this.#delivered(requester.id, [line.id]);
    this.#hurry(requester.id);
  }

  /** Counts a routed message from `from` to `to`; false past `PEER_RATE`. */
  #allow(from: AgentId, to: AgentId): boolean {
    const now = (this.#d.now ?? Date.now)();
    const key = `${from}>${to}`;
    const recent = (this.#sent.get(key) ?? []).filter((at) => at > now - PEER_RATE.perMs);
    if (recent.length >= PEER_RATE.messages) return false;
    this.#sent.set(key, [...recent, now]);
    return true;
  }

  /**
   * Sends an ask's answer to the asking session. Not for asks that stand for one of its
   * permission requests (same id as the request's mark): the answer settles the request, and
   * the session goes on with it. Nor for asks the host withdrew.
   */
  async #answerToAsker(line: TaskEvent): Promise<void> {
    const ask = await this.#ask(line);
    if (!ask?.answer || ask.answeredBy === 'system') return;
    const mark = await this.#d.repos.marks.findById(ask.id as string as EntryId);
    if (mark?.kind === 'permission_request') return;
    const live = await this.#chat(ask.taskId, ask.sessionId);
    if (!live) return;
    const chosen = ask.options.find((o) => o.id === ask.answer?.optionId);
    const by = ask.answeredBy === 'owner' ? 'the owner' : 'the requesting task';
    const text = [
      `Your ask ${ask.id} ("${firstLine(ask.text)}") was answered by ${by}:`,
      ...(chosen ? [`Option ${chosen.id}: ${chosen.label}`] : []),
      ...(ask.answer.text === '' ? [] : [ask.answer.text]),
    ].join('\n');
    let source: MessageSource = 'user';
    if (ask.answeredBy !== null && isSession(ask.answeredBy)) {
      const hops = hopsOf(line) + 1;
      if (hops > PEER_HOPS_MAX || !this.#allow(ask.answeredBy, live.id)) {
        this.#d.logger.warn({ askId: ask.id }, 'answer not delivered: chain or rate limit');
        return;
      }
      source = { agentId: ask.answeredBy, agentSend: true, hops };
    }
    await this.#d.sendMessage(live.id, {
      messageId: newMessageId(),
      text,
      attachments: [],
      source,
    });
    await this.#delivered(ask.taskId, [line.id]);
  }

  async #childEvent(
    childId: TaskId,
    kind: ChildEvent['kind'],
    source: TaskEvent | string,
    known?: Task,
    idleDetail?: string,
  ): Promise<void> {
    const line = typeof source === 'string' ? null : source;
    const sourceId = typeof source === 'string' ? source : source.id;
    const child = known ?? (await this.#d.repos.tasks.findById(childId));
    const target = child?.requesterId ?? child?.parentId ?? null;
    if (!child || target === null) return;
    // The requester's own close or escalation needs no word back.
    if (kind !== 'stalled' && line && isSession(line.actor)) {
      const actor = await this.#d.repos.agents.findById(line.actor);
      if (actor?.taskId === target) return;
    }
    const key = await this.#keyOf(child);
    const routine = kind === 'closed' && line?.payload['to'] === 'done';
    if (routine) {
      const summary = child.closeSummary
        ? clip(firstLine(child.closeSummary), DONE_LINE_MAX)
        : 'done';
      // The last sub-task at work just closed: nothing more is coming soon, so send at once.
      const last = !(await this.#working(target));
      this.#add(
        target,
        {
          childId,
          kind,
          routine,
          text: `${key} "${child.title}": ${summary}`,
          sourceIds: [sourceId],
        },
        last ? (this.#d.now ?? Date.now)() : undefined,
      );
      return;
    }
    const detail =
      kind === 'closed'
        ? `${child.lifecycle}${child.closeSummary ? `: ${firstLine(child.closeSummary)}` : ''}`
        : kind === 'stalled'
          ? `stalled (${child.stall?.reason ?? 'unknown'}${child.stall?.detail ? `: ${child.stall.detail}` : ''})`
          : kind === 'idle'
            ? (idleDetail ?? 'idle without closing.')
            : 'an ask went to the owner';
    this.#add(target, {
      childId,
      kind,
      routine,
      text: `${key} "${child.title}": ${detail}`,
      sourceIds: [sourceId],
    });
  }

  /** Whether a sub-task `target` hears of is open with a session at work. */
  async #working(target: TaskId): Promise<boolean> {
    const { tasks, agents } = this.#d.repos;
    const [requested, children] = await Promise.all([
      tasks.listRequestedBy([target]),
      tasks.listChildren([target]),
    ]);
    const open = [...requested, ...children.filter((c) => c.requesterId === null)].filter(
      (t) => t.lifecycle === 'open',
    );
    if (open.length === 0) return false;
    const sessions = await agents.listByTasks(open.map((t) => t.id));
    // A session that has not run a turn yet was just started (a dependent of the closed task).
    return sessions.some(
      (s) =>
        s.closedAt === null &&
        (WORKING.includes(s.status) || waitsOnOwner(s) || s.lastActivityAt === null),
    );
  }

  /** Adds an event to `target`'s batch, due at `dueAt` (by default as `addChildEvent` says). */
  #add(target: TaskId, event: ChildEvent, dueAt?: number): void {
    const now = (this.#d.now ?? Date.now)();
    const { state, due } = addChildEvent(this.#batches, target, event, now, dueAt);
    this.#batches = state;
    this.#flushAt(due, now);
  }

  /** Sends `target`'s waiting batch now: an urgent message just went to it. */
  #hurry(target: TaskId): void {
    const now = (this.#d.now ?? Date.now)();
    const { state, due } = hurryBatch(this.#batches, target, now);
    this.#batches = state;
    this.#flushAt(due, now);
  }

  #flushAt(due: number | null, now: number): void {
    if (due === null) return;
    const setTimer = this.#d.setTimer ?? ((run, ms) => setTimeout(run, ms).unref());
    setTimer(
      () => {
        void this.flush().catch((err: unknown) => {
          this.#d.logger.error({ err }, 'sending sub-task updates failed');
        });
      },
      Math.max(0, due - now),
    );
  }

  /** Sends every batch that is due: one message to each chat that created some of its sub-tasks. */
  async flush(): Promise<void> {
    if (this.#closed) return;
    const { state, due } = takeDueBatches(this.#batches, (this.#d.now ?? Date.now)());
    this.#batches = state;
    for (const { target, events } of due) {
      const task = await this.#d.repos.tasks.findById(target);
      if (task?.lifecycle !== 'open') continue;
      const children = await this.#d.repos.tasks.findByIds([
        ...new Set(events.map((e) => e.childId)),
      ]);
      const creators = new Map(children.map((c) => [c.id, creatorOf(c)]));
      const byChat = new Map<AgentId, { chat: Agent; events: ChildEvent[] }>();
      for (const event of events) {
        const chat = await this.#chat(target, creators.get(event.childId) ?? null);
        if (!chat) continue;
        const group = byChat.get(chat.id) ?? { chat, events: [] };
        group.events.push(event);
        byChat.set(chat.id, group);
      }
      for (const { chat, events: own } of byChat.values()) {
        const first = own[0];
        const childSession = first ? await this.#live(first.childId) : undefined;
        const done = own.filter((e) => e.routine);
        const text = [
          'Updates on sub-tasks of your task:',
          ...own.filter((e) => !e.routine).map((e) => `- ${e.text}`),
          ...(done.length > 0
            ? [`Done (${String(done.length)}):`, ...done.map((e) => `- ${e.text}`)]
            : []),
          '',
          `Read one with ${TASK_TOOL_NAMES.read}; close what is finished, or continue.`,
        ].join('\n');
        try {
          await this.#d.sendMessage(chat.id, fromAgent(childSession?.id ?? chat.id, text));
          await this.#delivered(
            target,
            own.flatMap((e) => e.sourceIds),
          );
        } catch (err) {
          this.#d.logger.warn({ err, taskId: target }, 'waking a parent task failed');
        }
      }
    }
  }
}
