import type { Clock, ItemUseCases, Repositories, TaskUseCases } from '@modelboard/core';
import {
  APPROVAL_OPTION_IDS,
  CATCHUP_TEXT_MAX,
  deriveTaskStatus,
  waitsOnOwner,
  isHandoffTurn,
  NOTE_TEXT_MAX,
  newItemId,
  permissionDecisionOf,
  TASK_SIGNALS_PROTOCOL,
} from '@modelboard/shared';
import type {
  AccountRef,
  Agent,
  AgentId,
  AskAnswer,
  AskId,
  Effort,
  ModelId,
  PermissionDecisionInput,
  PermissionRequestId,
  Task,
  TaskId,
  StallReason,
  TaskStall,
  TaskTurn,
  WorkerTaskSignal,
  WorkerTurnStall,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import { LIMIT_HANDOFF_NOTE } from './handoff-texts.ts';
import { isStallText, PROMPT_TOO_LONG_TEXT } from '../sessions/turn-protocol.ts';

/** What the next session on a task runs with, and the session it takes over from. */
export interface NextTaskSession {
  role: Agent['role'];
  model: ModelId;
  effort: Effort;
  handoffFrom: AgentId;
  /** Absent: the account of the session it takes over from. Null: the active account. */
  account?: AccountRef | null;
  /** Added to the new session's first message. */
  note?: string;
}

/** Starts a session on the task (a new agent row with its `taskId`). */
export type StartTaskSession = (taskId: TaskId, next: NextTaskSession) => Promise<void>;

export interface TaskSessionsDeps {
  repos: Repositories;
  tasks: Pick<
    TaskUseCases,
    'recordTurn' | 'appendJournal' | 'openAsk' | 'answerAsk' | 'writeCatchup'
  >;
  items: Pick<ItemUseCases, 'createItem'>;
  startTaskSession: StartTaskSession;
  /** Settles a permission request of the agent's worker as its ask was answered. */
  decidePermission: (
    agentId: AgentId,
    requestId: PermissionRequestId,
    decision: PermissionDecisionInput & { answer?: AskAnswer },
  ) => Promise<unknown>;
  /** Whether the agent's handoff was requested because its context reached the limit. */
  limitHandoff?: (agentId: AgentId) => Promise<boolean>;
  /** Whether the task goes on in a new session after the agent's turn (`HandoffGuard.goesOn`). */
  goesOn?: (agentId: AgentId, tooLong: boolean) => Promise<boolean>;
  clock: Clock;
  logger: Logger;
  /** How long a working session may show no output before its task counts as stalled. */
  quietMs?: number;
  sweepMs?: number;
}

const MINUTE = 60_000;
const QUIET_MS = 15 * MINUTE;
const SWEEP_MS = MINUTE;

/** Statuses of a session that is still on its turn. */
const MID_TURN: readonly Agent['status'][] = ['running', 'queued', 'awaiting_permission'];

/** What a session started by an automatic handoff is told: nobody asked for new work. */
export const SCHEDULED_HANDOFF_NOTE =
  'This session continues from an automatic handoff, made because the last session was idle ' +
  'with a large context. Read the handoff below, then wait for new input; do not start new work.';

/** What a session started by an account switch's handoff is told. */
export const SWITCH_HANDOFF_NOTE =
  'This session continues from a handoff the owner asked for to move this chat to another ' +
  'account; the last session was idle. Read the handoff below, then wait for new input or for ' +
  'what the handoff says it waits on; do not start new work.';

type TurnEnded = Extract<WorkerTaskSignal, { kind: 'turn_ended' }>;

/** Stall reasons earlier workers give a turn that ended without a protocol call. */
const ENDED_WITHOUT_CALL: readonly StallReason[] = ['no_report', 'permission_denied'];

/** Of a task's open chats, the one whose last turn ended last. */
const lastActiveOf = (sessions: readonly Agent[]): Agent | undefined =>
  sessions
    .filter((s) => s.closedAt === null)
    .reduce<Agent | undefined>((last, s) => {
      const at = s.lastActivityAt ?? s.createdAt;
      return last && (last.lastActivityAt ?? last.createdAt) >= at ? last : s;
    }, undefined);

/**
 * Which of the tasks are Reported (design §3): the owner's turn, with no permission waiting, not
 * in review, stalled, running or waiting.
 */
export const reportedTasks = async (
  repos: Pick<Repositories, 'tasks' | 'agents' | 'taskDependencies'>,
  taskIds: readonly TaskId[],
): Promise<Set<TaskId>> => {
  if (taskIds.length === 0) return new Set();
  const [tasks, sessions, dependencies, children] = await Promise.all([
    repos.tasks.findByIds(taskIds),
    repos.agents.listByTasks(taskIds),
    repos.taskDependencies.listByTasks(taskIds),
    repos.tasks.listChildren(taskIds),
  ]);
  const targets = await repos.tasks.findByIds([...new Set(dependencies.map((d) => d.dependsOnId))]);
  const closed = new Set(targets.filter((t) => t.lifecycle !== 'open').map((t) => t.id));
  return new Set(
    tasks
      .filter(
        (task) =>
          deriveTaskStatus({
            task,
            sessions: sessions.filter((s) => s.taskId === task.id),
            openDependencies: dependencies.filter(
              (d) => d.taskId === task.id && !closed.has(d.dependsOnId),
            ).length,
            openChildren: children.filter((c) => c.parentId === task.id && c.lifecycle === 'open')
              .length,
          }) === 'reported',
      )
      .map((task) => task.id),
  );
};

/**
 * Records on tasks what the host learns about their sessions (design §3 Stalled, §4.2, §4.4):
 * the workers' turn ends, stalls and asks, workers that died, and sessions that went quiet while
 * working. A turn that handed off starts the next session on the same task.
 */
export class TaskSessions {
  readonly #d: TaskSessionsDeps;
  /** Per agent, when the host last saw output from it. */
  readonly #lastOutput = new Map<AgentId, number>();
  /** Agents whose output this host has seen; the first output clears a stored quiet stall. */
  readonly #heard = new Set<AgentId>();
  /**
   * Sessions on workers that send no task signals whose `handoff` call was recorded: the next
   * session starts once their turn is over.
   */
  readonly #handoffs = new Set<AgentId>();
  /** Sessions whose current turn reported its start (`turn_started`); they report its end. */
  readonly #inTurn = new Set<AgentId>();
  /** One agent's work is done in the order it came. */
  readonly #queues = new Map<AgentId, Promise<void>>();
  #timer: NodeJS.Timeout | null = null;

  constructor(deps: TaskSessionsDeps) {
    this.#d = deps;
  }

  start(): void {
    this.#timer = setInterval(() => {
      void this.sweep();
    }, this.#d.sweepMs ?? SWEEP_MS);
    this.#timer.unref();
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Resolves once the signal is recorded; failures are logged. */
  signal(agentId: AgentId, signal: WorkerTaskSignal): Promise<void> {
    if (signal.kind === 'turn_started') this.#inTurn.add(agentId);
    if (signal.kind === 'turn_ended') this.#inTurn.delete(agentId);
    return this.#serial(agentId, () => this.#handle(agentId, signal));
  }

  /**
   * The session's `handoff` tool recorded its handoff card. A turn that reported its start
   * reports its end, which starts the next session. Otherwise (an earlier worker, or a chat that
   * became a task during this turn) the next session starts once the agent is no longer on its
   * turn (`agentChanged`).
   */
  handoffRecorded(agentId: AgentId, workerProtocol: number | null): Promise<void> {
    const signalled =
      workerProtocol !== null &&
      workerProtocol >= TASK_SIGNALS_PROTOCOL &&
      this.#inTurn.has(agentId);
    if (!signalled) this.#handoffs.add(agentId);
    return Promise.resolve();
  }

  /** An agent row changed, as its worker published it. */
  agentChanged(agent: Agent): void {
    if (MID_TURN.includes(agent.status) || !this.#handoffs.delete(agent.id)) return;
    void this.#serial(agent.id, async () => {
      const found = await this.#taskOf(agent.id);
      // A turn that ended stalled waits for the owner, as a signalled one does.
      if (found?.task.lifecycle === 'open' && found.task.stall === null) {
        await this.#startNext(found.agent, found.task);
      }
    });
  }

  /** The agent's worker sent output (an entry or streamed text). */
  output(agentId: AgentId): void {
    this.#lastOutput.set(agentId, Date.parse(this.#d.clock.now()));
    if (this.#heard.has(agentId)) return;
    this.#heard.add(agentId);
    void this.#serial(agentId, async () => {
      const found = await this.#taskOf(agentId);
      if (found?.task.stall?.reason === 'no_output') {
        await this.#d.tasks.recordTurn(found.task.id, { stall: null });
      }
    });
  }

  /**
   * The agent's worker died mid-turn; its open permission requests (`deniedRequests`) were
   * denied. Their asks are withdrawn and the task is stalled.
   */
  processDied(agentId: AgentId, deniedRequests: readonly string[]): Promise<void> {
    return this.#serial(agentId, async () => {
      const found = await this.#taskOf(agentId);
      if (!found) return;
      await this.#stall(found.task, agentId, {
        reason: 'process_died',
        detail: null,
        resetsAt: null,
      });
      for (const id of deniedRequests) {
        await this.#settleAsk(
          id as AskId,
          { optionId: null, text: 'Withdrawn: the agent process stopped.' },
          'system',
          agentId,
        );
      }
    });
  }

  /**
   * Catches up after the host was away, when signals may have been lost: closes the asks of
   * permission requests that are no longer pending, settles the requests still pending whose
   * asks were answered, and starts the next session of tasks whose last turn was a handoff, from
   * the open chat that ended it.
   */
  async reconcile(): Promise<void> {
    const { repos, logger } = this.#d;
    try {
      const projects = await repos.projects.list();
      const tasks = (
        await Promise.all(projects.map((p) => repos.tasks.listByProject(p.id, 'open')))
      ).flat();
      const ids = tasks.map((t) => t.id);
      const [asks, sessions] = await Promise.all([
        repos.asks.listByTasks(ids, false),
        repos.agents.listByTasks(ids),
      ]);
      // Only a session on its turn or with waiting prompts can have a request pending.
      const mayWait = new Set(
        sessions.filter((s) => MID_TURN.includes(s.status) || waitsOnOwner(s)).map((s) => s.id),
      );
      const asking = asks.filter(
        (a) =>
          (a.kind === 'approval' || a.kind === 'question') &&
          a.sessionId !== null &&
          (a.answer === null || mayWait.has(a.sessionId)),
      );
      const marks = await repos.marks.listByAgents([
        ...new Set(asking.flatMap((a) => (a.sessionId === null ? [] : [a.sessionId]))),
      ]);
      for (const ask of asking) {
        const sessionId = ask.sessionId;
        if (sessionId === null) continue;
        const mark = marks.get(sessionId)?.find((m) => m.id === (ask.id as string));
        const decision = mark?.kind === 'permission_request' ? mark.data['decision'] : undefined;
        const answered = permissionDecisionOf(ask);
        if (answered !== null) {
          if (decision !== 'pending') continue;
          const requestId = ask.id as string as PermissionRequestId;
          try {
            await this.#d.decidePermission(sessionId, requestId, {
              ...answered,
              ...(ask.answer !== null && { answer: ask.answer }),
            });
          } catch (err) {
            logger.warn({ err, askId: ask.id }, 'settling an answered permission request failed');
          }
          continue;
        }
        if (decision !== 'allowed' && decision !== 'denied') continue;
        const { allow, deny } = APPROVAL_OPTION_IDS;
        const answer: AskAnswer =
          ask.kind === 'approval'
            ? { optionId: decision === 'allowed' ? allow : deny, text: '' }
            : { optionId: null, text: 'Settled in the permission prompt.' };
        await this.#serial(sessionId, () => this.#settleAsk(ask.id, answer, 'system', sessionId));
      }
      for (const task of tasks) {
        const lastTurn = task.lastTurn;
        if (lastTurn?.kind !== 'handoff') continue;
        const last = lastActiveOf(sessions.filter((s) => s.taskId === task.id));
        if (last?.status !== 'idle' || last.createdAt > lastTurn.at) continue;
        await this.#serial(last.id, () => this.#startNext(last, task));
      }
    } catch (err) {
      logger.error({ err }, 'catching up on task sessions failed');
    }
  }

  /** Marks the tasks with an open chat that has been working without output for too long. */
  async sweep(): Promise<void> {
    const { repos, clock, logger } = this.#d;
    try {
      const now = Date.parse(clock.now());
      const working = (await repos.agents.listByStatus(['running'])).filter(
        // One that waits on the owner is not quiet by itself.
        (a) => a.taskId !== null && a.closedAt === null && !waitsOnOwner(a),
      );
      const ids = new Set(working.map((a) => a.id));
      for (const id of this.#lastOutput.keys()) if (!ids.has(id)) this.#lastOutput.delete(id);
      for (const agent of working) {
        const last = this.#lastOutput.get(agent.id);
        if (last === undefined) {
          this.#lastOutput.set(agent.id, now);
          continue;
        }
        if (now - last < (this.#d.quietMs ?? QUIET_MS)) continue;
        // The next output clears the stall; another comes only after another quiet stretch.
        this.#lastOutput.set(agent.id, now);
        this.#heard.delete(agent.id);
        await this.#serial(agent.id, async () => {
          const found = await this.#taskOf(agent.id);
          if (!found || found.task.stall) return;
          const minutes = Math.round((now - last) / MINUTE);
          await this.#stall(found.task, agent.id, {
            reason: 'no_output',
            detail: `No output for ${String(minutes)} minutes while working.`,
            resetsAt: null,
          });
        });
      }
    } catch (err) {
      logger.error({ err }, 'looking for quiet task sessions failed');
    }
  }

  #serial(agentId: AgentId, work: () => Promise<void>): Promise<void> {
    const run = (this.#queues.get(agentId) ?? Promise.resolve())
      .then(work)
      .catch((err: unknown) => {
        this.#d.logger.error({ err, agentId }, 'recording a task session event failed');
      });
    this.#queues.set(agentId, run);
    void run.then(() => {
      if (this.#queues.get(agentId) === run) this.#queues.delete(agentId);
    });
    return run;
  }

  async #taskOf(agentId: AgentId): Promise<{ agent: Agent; task: Task } | null> {
    const agent = await this.#d.repos.agents.findById(agentId);
    const taskId = agent?.taskId ?? null;
    if (!agent || taskId === null) return null;
    const task = await this.#d.repos.tasks.findById(taskId);
    return task ? { agent, task } : null;
  }

  async #handle(agentId: AgentId, signal: WorkerTaskSignal): Promise<void> {
    if (signal.kind === 'ask_settled') {
      await this.#settleAsk(signal.askId, signal.answer, signal.by, agentId);
      return;
    }
    const found = await this.#taskOf(agentId);
    if (!found) return;
    const { agent, task } = found;
    const ofTurn = signal.kind === 'turn_started' || signal.kind === 'turn_ended';
    // Background jobs still wake a session that another continued; its turns say nothing about
    // the task.
    if (ofTurn && (await this.#continued(agent))) return;
    switch (signal.kind) {
      case 'turn_started':
        this.#lastOutput.set(agentId, Date.parse(this.#d.clock.now()));
        if (task.stall) await this.#d.tasks.recordTurn(task.id, { stall: null });
        return;
      case 'turn_ended':
        await this.#turnEnded(agent, task, signal);
        return;
      case 'compacted':
        // The task keeps running: stalling it would stop useful work.
        await this.#d.tasks.appendJournal(task.id, agentId, 'compacted_without_handoff', {
          trigger: signal.trigger,
        });
        return;
      case 'ask_opened':
        if (task.lifecycle !== 'open') return;
        await this.#d.tasks.openAsk(
          {
            id: signal.askId,
            taskId: task.id,
            sessionId: agentId,
            kind: signal.askKind,
            text: signal.text,
            options: signal.options,
            defaultOptionId: null,
            blocking: true,
            whileWaiting: null,
            // Only the owner's answer reaches the waiting session (through the asks api).
            audience: 'owner',
          },
          agentId,
        );
        return;
    }
  }

  async #continued(agent: Agent): Promise<boolean> {
    if (agent.closedAt === null || agent.taskId === null) return false;
    const sessions = await this.#d.repos.agents.listByTasks([agent.taskId]);
    return sessions.some((s) => s.parentAgentId === agent.id);
  }

  async #turnEnded(agent: Agent, task: Task, signal: TurnEnded): Promise<void> {
    const { tasks, clock } = this.#d;
    // The user stopped the turn: it leaves the task where it was, unread state included.
    if (signal.interrupted) {
      if (task.stall) await tasks.recordTurn(task.id, { stall: null });
      return;
    }
    const tooLong = PROMPT_TOO_LONG_TEXT.test(signal.stall?.detail ?? '');
    if (
      (signal.stall !== null || signal.ended === 'none') &&
      (await this.#d.goesOn?.(agent.id, tooLong)) === true
    ) {
      if (task.stall) await tasks.recordTurn(task.id, { stall: null });
      return;
    }
    const now = clock.now();
    // A protocol tool may have recorded this turn's end already, with more to say about it.
    const recorded = task.lastTurn !== null && task.lastTurn.at >= signal.startedAt;
    const lastTurn: TaskTurn =
      recorded && task.lastTurn
        ? task.lastTurn
        : { kind: signal.ended, at: now, waitsOnChildren: false, proseQuestion: false };
    // Workers on earlier releases stall a turn that ended without a protocol call; turns end
    // that way now.
    const stall =
      signal.stall && !ENDED_WITHOUT_CALL.includes(signal.stall.reason) ? signal.stall : null;
    await tasks.recordTurn(task.id, { lastTurn, stall: stall && this.#stallAt(stall) });
    if (stall) {
      await tasks.appendJournal(task.id, agent.id, 'status_changed', {
        status: 'stalled',
        reason: stall.reason,
      });
    }
    if (
      stall &&
      signal.ended === 'none' &&
      signal.lastText !== null &&
      !isStallText(signal.lastText, stall)
    ) {
      await this.#keepAsNote(task, agent.id, signal.lastText);
    }
    if (signal.ended === 'handoff' && stall === null && task.lifecycle === 'open') {
      await this.#startNext(agent, task);
    }
  }

  /**
   * Starts the chat that continues `agent` on its task, once: its handoff closes `agent`.
   */
  async #startNext(agent: Agent, task: Task): Promise<void> {
    const { repos, logger } = this.#d;
    const latest = await repos.agents.findById(agent.id);
    if (latest?.closedAt !== null || latest.taskId !== task.id) return;
    const scheduled = isHandoffTurn(latest) && latest.handoff?.manual === false;
    // An account switch's main chat: its successor starts on the chat's account, the switch's.
    const switched = latest.freshStart !== null;
    try {
      const atLimit = (await this.#d.limitHandoff?.(agent.id)) === true;
      const note = atLimit
        ? LIMIT_HANDOFF_NOTE
        : !scheduled
          ? undefined
          : switched
            ? SWITCH_HANDOFF_NOTE
            : SCHEDULED_HANDOFF_NOTE;
      await this.#d.startTaskSession(task.id, {
        role: latest.role,
        model: latest.model,
        effort: latest.effort,
        handoffFrom: latest.id,
        ...(switched && { account: latest.account }),
        ...(note !== undefined && { note }),
      });
    } catch (err) {
      logger.error({ err, agentId: agent.id, taskId: task.id }, 'starting the next session failed');
      const why = err instanceof Error ? err.message : String(err);
      await this.#stall(task, agent.id, {
        reason: 'error',
        detail: `The next session did not start: ${why}`,
        resetsAt: null,
      });
      // The stall clears with the next turn and its tile shows no detail; Needs you keeps it.
      await this.#tellOwner(
        task.id,
        `- After session ${agent.id} handed off, the next session did not start (${why}). ` +
          'Start one from this task; its first message has the handoff.',
      ).catch((e: unknown) => {
        logger.error({ err: e, taskId: task.id }, 'noting the failed start failed');
      });
    }
  }

  /** An agent at its context limit wrote no handoff, and nothing waits for its task to go on. */
  async handoffGaveUp(agentId: AgentId, reason: string): Promise<void> {
    const agent = await this.#d.repos.agents.findById(agentId);
    const task = agent?.taskId ? await this.#d.repos.tasks.findById(agent.taskId) : undefined;
    if (task?.lifecycle !== 'open') return;
    await this.#stall(task, agentId, {
      reason: 'error',
      detail: `The chat is at its context limit and its handoff failed: ${reason}`,
      resetsAt: null,
    });
    await this.#tellOwner(
      task.id,
      `- Session ${agentId} is at its context limit and its handoff failed (${reason}). Send it ` +
        'a message: the task then goes on in a new chat.',
    );
  }

  /** Puts `line` first in the task's Needs you, keeping what is there. */
  async #tellOwner(taskId: TaskId, line: string): Promise<void> {
    const current = (await this.#d.repos.taskCatchups.find(taskId))?.text.trim() ?? '';
    const text = (current === '' ? line : `${line}\n${current}`).slice(0, CATCHUP_TEXT_MAX);
    await this.#d.tasks.writeCatchup(taskId, text, 'system');
  }

  #stallAt(stall: WorkerTurnStall): TaskStall {
    return { ...stall, detail: stall.detail?.slice(0, 2_000) ?? null, at: this.#d.clock.now() };
  }

  async #stall(task: Task, agentId: AgentId, stall: WorkerTurnStall): Promise<void> {
    await this.#d.tasks.recordTurn(task.id, { stall: this.#stallAt(stall) });
    await this.#d.tasks.appendJournal(task.id, agentId, 'status_changed', {
      status: 'stalled',
      reason: stall.reason,
    });
  }

  /** The turn's last text as a note card on the task, so nothing it said is lost. */
  async #keepAsNote(task: Task, agentId: AgentId, text: string): Promise<void> {
    const board = await this.#d.repos.boards.findByProject(task.projectId);
    if (!board) return;
    await this.#d.items.createItem(board.id, {
      id: newItemId(),
      kind: 'note',
      taskId: task.id,
      sourceSessionId: agentId,
      data: { text: text.slice(0, NOTE_TEXT_MAX) },
    });
  }

  /** Answers an ask of `sessionId` still open; one answered meanwhile stays as it is. */
  async #settleAsk(
    askId: AskId,
    answer: AskAnswer,
    by: 'owner' | 'system',
    sessionId: AgentId,
  ): Promise<void> {
    const ask = await this.#d.repos.asks.findById(askId);
    if (!ask || ask.answer || ask.sessionId !== sessionId) return;
    await this.#d.tasks.answerAsk(askId, answer, by);
  }
}
