import { latestSession } from '@modelboard/core';
import type { Repositories, TaskUseCases } from '@modelboard/core';
import { AgentId, AskId, newMessageId, TASK_TOOL_NAMES, taskKey } from '@modelboard/shared';
import type {
  Agent,
  Ask,
  InternalMessageInput,
  MessageSource,
  ProjectEvent,
  Task,
  TaskEvent,
  TaskId,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { SessionOptions } from '../tools/task-binding.ts';
import { addChildEvent, NO_BATCHES, takeDueBatches } from './child-batch.ts';
import type { BatchState, ChildEvent } from './child-batch.ts';

export interface TaskRouterDeps {
  repos: Pick<Repositories, 'tasks' | 'asks' | 'agents' | 'projects'>;
  tasks: Pick<TaskUseCases, 'escalateAsk'>;
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
  startTaskSession: (taskId: TaskId, options: SessionOptions, actor: AgentId) => Promise<Agent>;
  logger: Pick<Logger, 'warn' | 'error'>;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => void;
}

const isSession = (actor: string): actor is AgentId => AgentId.safeParse(actor).success;

const firstLine = (text: string): string =>
  text.split('\n').find((line) => line.trim() !== '') ?? '';

/** A message the host composed from what agents wrote, quoted as coming from `from`. */
const fromAgent = (from: AgentId, text: string): InternalMessageInput => ({
  messageId: newMessageId(),
  text,
  attachments: [],
  source: { agentId: from, agentSend: true, hops: 1 },
});

/**
 * Routes task events to the sessions that act on them (design §4.5): an ask for the requester
 * goes to the requester's live session (one is started if it has none), an answer goes to the
 * asking task's session, and a sub-task that closed, stalled or had an ask escalated wakes its
 * requester (else its parent) with one message per 30 s batch. It hears the host's own events
 * and those the api forwards.
 */
export class TaskRouter {
  readonly #d: TaskRouterDeps;
  #batches: BatchState = NO_BATCHES;
  /** The stall each task was last seen with, so each stall is reported once. */
  readonly #stalls = new Map<TaskId, string>();
  #closed = false;

  constructor(deps: TaskRouterDeps) {
    this.#d = deps;
  }

  close(): void {
    this.#closed = true;
  }

  /** Reacts to one project event; failures are logged, never thrown. */
  handle(event: ProjectEvent): void {
    if (this.#closed) return;
    void this.#route(event).catch((err: unknown) => {
      this.#d.logger.error({ err, type: event.type }, 'routing a task event failed');
    });
  }

  async #route(event: ProjectEvent): Promise<void> {
    if (event.type === 'task.upserted') {
      await this.#onTask(event.task);
      return;
    }
    if (event.type !== 'task.event') return;
    const line = event.event;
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
        if (to === 'done' || to === 'dropped') await this.#childEvent(line.taskId, 'closed', line);
        return;
      }
      default:
        return;
    }
  }

  async #onTask(task: Task): Promise<void> {
    if (task.stall === null) {
      this.#stalls.delete(task.id);
      return;
    }
    if (this.#stalls.get(task.id) === task.stall.at) return;
    this.#stalls.set(task.id, task.stall.at);
    await this.#childEvent(task.id, 'stalled', null, task);
  }

  async #keyOf(task: Task): Promise<string> {
    const project = await this.#d.repos.projects.findById(task.projectId);
    return taskKey(project?.key ?? '?', task.number);
  }

  async #live(taskId: TaskId): Promise<Agent | undefined> {
    return latestSession(await this.#d.repos.agents.listByTasks([taskId]));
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
    const live = await this.#live(requester.id);
    if (live) {
      await this.#d.sendMessage(live.id, fromAgent(ask.sessionId, text));
    } else {
      await this.#d.startTaskSession(requester.id, { note: text }, ask.sessionId);
    }
  }

  async #answerToAsker(line: TaskEvent): Promise<void> {
    const ask = await this.#ask(line);
    if (!ask?.answer) return;
    const live = await this.#live(ask.taskId);
    if (!live) return;
    const chosen = ask.options.find((o) => o.id === ask.answer?.optionId);
    const by = ask.answeredBy === 'owner' ? 'the owner' : 'the requesting task';
    const text = [
      `Your ask ${ask.id} ("${firstLine(ask.text)}") was answered by ${by}:`,
      ...(chosen ? [`Option ${chosen.id}: ${chosen.label}`] : []),
      ...(ask.answer.text === '' ? [] : [ask.answer.text]),
    ].join('\n');
    const source: MessageSource =
      ask.answeredBy !== null && isSession(ask.answeredBy)
        ? { agentId: ask.answeredBy, agentSend: true, hops: 1 }
        : 'user';
    await this.#d.sendMessage(live.id, {
      messageId: newMessageId(),
      text,
      attachments: [],
      source,
    });
  }

  async #childEvent(
    childId: TaskId,
    kind: ChildEvent['kind'],
    line: TaskEvent | null,
    known?: Task,
  ): Promise<void> {
    const child = known ?? (await this.#d.repos.tasks.findById(childId));
    const target = child?.requesterId ?? child?.parentId ?? null;
    if (!child || target === null) return;
    // The requester's own escalation needs no word back.
    if (kind === 'escalated' && line && isSession(line.actor)) {
      const actor = await this.#d.repos.agents.findById(line.actor);
      if (actor?.taskId === target) return;
    }
    const key = await this.#keyOf(child);
    const detail =
      kind === 'closed'
        ? `${child.lifecycle}${child.closeSummary ? `: ${firstLine(child.closeSummary)}` : ''}`
        : kind === 'stalled'
          ? `stalled (${child.stall?.reason ?? 'unknown'}${child.stall?.detail ? `: ${child.stall.detail}` : ''})`
          : 'an ask went to the owner';
    const now = (this.#d.now ?? Date.now)();
    const { state, opened } = addChildEvent(
      this.#batches,
      target,
      { childId, kind, text: `${key} "${child.title}": ${detail}` },
      now,
    );
    this.#batches = state;
    if (opened !== null) {
      const setTimer = this.#d.setTimer ?? ((run, ms) => setTimeout(run, ms).unref());
      setTimer(() => {
        void this.flush().catch((err: unknown) => {
          this.#d.logger.error({ err }, 'sending sub-task updates failed');
        });
      }, opened - now);
    }
  }

  /** Sends every batch that is due. */
  async flush(): Promise<void> {
    if (this.#closed) return;
    const { state, due } = takeDueBatches(this.#batches, (this.#d.now ?? Date.now)());
    this.#batches = state;
    for (const { target, events } of due) {
      const [task, live] = await Promise.all([
        this.#d.repos.tasks.findById(target),
        this.#live(target),
      ]);
      if (task?.lifecycle !== 'open' || !live) continue;
      const first = events[0];
      const childSession = first ? await this.#live(first.childId) : undefined;
      const text = [
        'Updates on sub-tasks of your task:',
        ...events.map((e) => `- ${e.text}`),
        '',
        `Read one with ${TASK_TOOL_NAMES.read}; close what is finished, or continue.`,
      ].join('\n');
      try {
        await this.#d.sendMessage(live.id, fromAgent(childSession?.id ?? live.id, text));
      } catch (err) {
        this.#d.logger.warn({ err, taskId: target }, 'waking a parent task failed');
      }
    }
  }
}
