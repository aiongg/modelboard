import type { Clock, Repositories } from '@modelboard/core';
import { handoffInstruction, isHandoffTurn, newMessageId, toTimestamp } from '@modelboard/shared';
import type { AgentId, WorkerHandoffInput } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { HandoffAnswer } from './supervisor.ts';
import { reportedTasks } from './task-sessions.ts';

const MINUTE = 60_000;
/** Often enough that chats due together get their turn, one after another, within the window. */
const SWEEP_MS = 20_000;

export interface HandoffSchedulerDeps {
  repos: Repositories;
  clock: Clock;
  /** Asks the agent's worker for a handoff turn. */
  handoff: (agentId: AgentId, input: WorkerHandoffInput) => Promise<HandoffAnswer>;
  /** No user turn waits for a slot and one is free: a handoff would hold nobody up. */
  slotFree: () => boolean;
  logger: Logger;
  intervalMs?: number;
}

/**
 * Starts automatic handoff turns (the `autoHandoff` settings). A chat's turn writes its handoff
 * as a reply; a session on a task calls the `handoff` tool, and the next session on the task
 * starts from it. Every sweep it finds open, idle chats and the latest sessions of open tasks
 * with a large context whose last turn ended at least `handoffAfterMinutes` ago, but less
 * than `coldAfterMinutes` (the prompt cache's lifetime), and was not itself a handoff, and asks
 * the worker of the one nearest to expiry for a handoff turn. Handoffs run one at a time, only
 * while a slot is free and no user turn waits; the worker drops one that cannot start at once.
 * It runs in the host because workers exit once their agent is quiet; everything it needs is in
 * the database, so after a restart the next sweep picks up where the last host stopped.
 */
export class HandoffScheduler {
  readonly #d: HandoffSchedulerDeps;
  #timer: NodeJS.Timeout | null = null;
  #sweeping = false;
  /** `agentId@lastActivityAt` of idle periods whose worker would not start: not asked again. */
  #unavailable = new Set<string>();

  constructor(deps: HandoffSchedulerDeps) {
    this.#d = deps;
  }

  start(): void {
    const run = (): void => {
      void this.sweep();
    };
    run();
    this.#timer = setInterval(run, this.#d.intervalMs ?? SWEEP_MS);
    this.#timer.unref();
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Asks the chat due first; returns whether one queued a handoff turn. */
  async sweep(): Promise<boolean> {
    if (this.#sweeping) return false;
    this.#sweeping = true;
    const { repos, clock, logger } = this.#d;
    try {
      const settings = await repos.settings.get();
      if (!settings.autoHandoff || settings.handoffAfterMinutes >= settings.coldAfterMinutes) {
        return false;
      }
      if (!this.#d.slotFree()) return false;
      const busy = await repos.agents.listByStatus(['queued', 'running', 'awaiting_permission']);
      if (busy.some(isHandoffTurn)) return false;
      const now = Date.parse(clock.now());
      const ttl = settings.coldAfterMinutes * MINUTE;
      const due = await repos.agents.listHandoffDue({
        endedBefore: toTimestamp(new Date(now - settings.handoffAfterMinutes * MINUTE)),
        endedAfter: toTimestamp(new Date(now - ttl)),
        minContextTokens: settings.coldContextTokens,
      });
      // A task hands off only when it is the owner's turn and nothing else is going on.
      const reported = await reportedTasks(
        repos,
        due.flatMap((a) => (a.taskId === null ? [] : [a.taskId])),
      );
      const unavailable = new Set<string>();
      let queued = false;
      for (const agent of due) {
        const endedAt = agent.lastActivityAt;
        if (endedAt === null || (agent.taskId !== null && !reported.has(agent.taskId))) continue;
        const key = `${agent.id}@${endedAt}`;
        if (this.#unavailable.has(key)) {
          unavailable.add(key);
          continue;
        }
        if (queued) continue;
        try {
          const answer = await this.#d.handoff(agent.id, {
            messageId: newMessageId(),
            text: handoffInstruction(settings, false, agent.taskId !== null),
            afterActivityAt: endedAt,
            notAfter: toTimestamp(new Date(Date.parse(endedAt) + ttl)),
          });
          if (answer === 'unavailable') unavailable.add(key);
          queued = answer === 'queued';
        } catch (err) {
          logger.warn({ err, agentId: agent.id }, 'asking for a handoff turn failed');
        }
      }
      this.#unavailable = unavailable;
      return queued;
    } catch (err) {
      logger.error({ err }, 'looking for chats due a handoff failed');
      return false;
    } finally {
      this.#sweeping = false;
    }
  }
}
