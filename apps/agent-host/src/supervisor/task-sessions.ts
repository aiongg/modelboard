import type { Clock, ItemUseCases, Repositories, TaskUseCases } from '@modelboard/core';
import { NOTE_TEXT_MAX, newItemId } from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  AskId,
  Effort,
  ModelId,
  Task,
  TaskId,
  TaskStall,
  TaskTurn,
  WorkerTaskSignal,
  WorkerTurnStall,
} from '@modelboard/shared';
import type { Logger } from 'pino';

/** What the next session on a task runs with, and the session it takes over from. */
export interface NextTaskSession {
  role: Agent['role'];
  model: ModelId;
  effort: Effort;
  handoffFrom: AgentId;
}

/** Starts a session on the task (a new agent row with its `taskId`). */
export type StartTaskSession = (taskId: TaskId, next: NextTaskSession) => Promise<void>;

export interface TaskSessionsDeps {
  repos: Repositories;
  tasks: Pick<TaskUseCases, 'recordTurn' | 'appendJournal' | 'openAsk' | 'answerAsk'>;
  items: Pick<ItemUseCases, 'createItem'>;
  startTaskSession: StartTaskSession;
  clock: Clock;
  logger: Logger;
  /** How long a working session may show no output before its task counts as stalled. */
  quietMs?: number;
  sweepMs?: number;
}

const MINUTE = 60_000;
const QUIET_MS = 15 * MINUTE;
const SWEEP_MS = MINUTE;

type TurnEnded = Extract<WorkerTaskSignal, { kind: 'turn_ended' }>;

/**
 * Records on tasks what the host learns about their sessions (design §3 Stalled, §4.2, §4.4):
 * the workers' turn ends, stalls and asks, workers that died, and sessions that went quiet while
 * working. A turn that handed off starts the next session on the same task.
 */
export class TaskSessions {
  readonly #d: TaskSessionsDeps;
  /** Per agent, when the host last saw output from it. */
  readonly #lastOutput = new Map<AgentId, number>();
  /** Agents whose task this host marked stalled for showing no output. */
  readonly #quiet = new Set<AgentId>();
  /** Sessions whose `handoff` call was recorded; the next session starts as their turn ends. */
  readonly #handoffs = new Set<AgentId>();
  /** One agent's signals are handled in the order they came. */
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
    return this.#serial(agentId, () => this.#handle(agentId, signal));
  }

  /**
   * The session's `handoff` tool recorded its handoff card. The session ends with its turn,
   * which its worker reports; then the next session on the task starts.
   */
  handoffRecorded(agentId: AgentId): Promise<void> {
    this.#handoffs.add(agentId);
    return Promise.resolve();
  }

  /** The agent's worker sent output (an entry or streamed text). */
  output(agentId: AgentId): void {
    this.#lastOutput.set(agentId, Date.parse(this.#d.clock.now()));
    if (!this.#quiet.delete(agentId)) return;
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
        await this.#settleAsk(id as AskId, {
          optionId: null,
          text: 'Withdrawn: the agent process stopped.',
        });
      }
    });
  }

  /** Marks the tasks of sessions that have been working without output for too long. */
  async sweep(): Promise<void> {
    const { repos, clock, logger } = this.#d;
    try {
      const now = Date.parse(clock.now());
      const working = (await repos.agents.listByStatus(['running'])).filter(
        (a) => a.taskId !== null,
      );
      const ids = new Set(working.map((a) => a.id));
      for (const id of this.#lastOutput.keys()) if (!ids.has(id)) this.#lastOutput.delete(id);
      for (const id of this.#quiet) if (!ids.has(id)) this.#quiet.delete(id);
      for (const agent of working) {
        const last = this.#lastOutput.get(agent.id);
        if (last === undefined) {
          this.#lastOutput.set(agent.id, now);
          continue;
        }
        if (now - last < (this.#d.quietMs ?? QUIET_MS) || this.#quiet.has(agent.id)) continue;
        this.#quiet.add(agent.id);
        await this.#serial(agent.id, async () => {
          const found = await this.#taskOf(agent.id);
          if (!found) return;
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
      await this.#settleAsk(signal.askId, signal.answer, signal.by);
      return;
    }
    const found = await this.#taskOf(agentId);
    if (!found) return;
    const { agent, task } = found;
    switch (signal.kind) {
      case 'turn_started':
        this.#lastOutput.set(agentId, Date.parse(this.#d.clock.now()));
        this.#quiet.delete(agentId);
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

  async #turnEnded(agent: Agent, task: Task, signal: TurnEnded): Promise<void> {
    const { tasks, clock, logger } = this.#d;
    const now = clock.now();
    // A protocol tool may have recorded this turn's end already, with more to say about it.
    const recorded = task.lastTurn !== null && task.lastTurn.at >= signal.startedAt;
    const lastTurn: TaskTurn =
      recorded && task.lastTurn
        ? { ...task.lastTurn, proseQuestion: task.lastTurn.proseQuestion || signal.proseQuestion }
        : {
            kind: signal.ended,
            at: now,
            waitsOnChildren: false,
            proseQuestion: signal.proseQuestion,
          };
    await tasks.recordTurn(task.id, {
      lastTurn,
      stall: signal.stall && this.#stallAt(signal.stall),
    });
    if (signal.stall) {
      await tasks.appendJournal(task.id, agent.id, 'status_changed', {
        status: 'stalled',
        reason: signal.stall.reason,
      });
    }
    if (signal.stall && signal.ended === 'none' && signal.lastText !== null) {
      await this.#keepAsNote(task, agent.id, signal.lastText);
    }
    const handedOff = this.#handoffs.delete(agent.id) || signal.ended === 'handoff';
    if (!handedOff || signal.stall !== null || task.lifecycle !== 'open') return;
    await tasks.appendJournal(task.id, agent.id, 'session_ended', { reason: 'handoff' });
    try {
      await this.#d.startTaskSession(task.id, {
        role: agent.role,
        model: agent.model,
        effort: agent.effort,
        handoffFrom: agent.id,
      });
    } catch (err) {
      logger.error({ err, agentId: agent.id, taskId: task.id }, 'starting the next session failed');
      await this.#stall(task, agent.id, {
        reason: 'error',
        detail: `The next session did not start: ${err instanceof Error ? err.message : String(err)}`,
        resetsAt: null,
      });
    }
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

  /** Answers an ask still open; one answered meanwhile stays as it is. */
  async #settleAsk(
    askId: AskId,
    answer: { optionId: string | null; text: string },
    by: 'owner' | 'system' = 'system',
  ): Promise<void> {
    const ask = await this.#d.repos.asks.findById(askId);
    if (!ask || ask.answer) return;
    await this.#d.tasks.answerAsk(askId, answer, by);
  }
}
