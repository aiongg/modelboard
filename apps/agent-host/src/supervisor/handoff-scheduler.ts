import type { Clock, Repositories } from '@modelboard/core';
import { handoffInstruction, isHandoffTurn, newMessageId, toTimestamp } from '@modelboard/shared';
import type { Agent, AgentId, Settings, WorkerHandoffInput } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { HandoffAnswer } from './supervisor.ts';
import { reportedTasks } from './task-sessions.ts';

const MINUTE = 60_000;
/** Often enough that chats due together get their turn, one after another, within the window. */
const SWEEP_MS = 20_000;
/** How long a switch's handoff turn may wait for its worker before it is asked again. */
const SWITCH_WINDOW_MS = 10 * MINUTE;

export interface HandoffSchedulerDeps {
  repos: Repositories;
  clock: Clock;
  /** Asks the agent's worker for a handoff turn. */
  handoff: (agentId: AgentId, input: WorkerHandoffInput) => Promise<HandoffAnswer>;
  /** No user turn waits for a slot and one is free: a handoff would hold nobody up. */
  slotFree: () => boolean;
  /** The account the chat's handoff turn would run on is full: no handoff turn runs there. */
  handoffAccountFull?: (agent: Agent) => Promise<boolean>;
  /** Drops a switch's pending handoff: the chat's next turn starts fresh instead. */
  dropSwitchHandoff?: (agentId: AgentId) => Promise<void>;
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
  /**
   * `agentId@lastActivityAt` of switch handoffs a worker queued. One its worker then dropped (the
   * conversation would not resume) is not asked again: the chat starts fresh at its next turn.
   */
  #switchAsked = new Set<string>();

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
    const unavailable = new Set<string>();
    let swept = false;
    try {
      if (!this.#d.slotFree()) return false;
      const busy = await repos.agents.listByStatus(['queued', 'running', 'awaiting_permission']);
      if (busy.some(isHandoffTurn)) return false;
      const settings = await repos.settings.get();
      swept = true;
      if (await this.#switchHandoff(settings, unavailable)) {
        for (const key of this.#unavailable) unavailable.add(key);
        return true;
      }
      if (!settings.autoHandoff || settings.handoffAfterMinutes >= settings.coldAfterMinutes) {
        return false;
      }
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
          if (await this.#d.handoffAccountFull?.(agent)) continue;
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
      return queued;
    } catch (err) {
      logger.error({ err }, 'looking for chats due a handoff failed');
      return false;
    } finally {
      if (swept) this.#unavailable = unavailable;
      this.#sweeping = false;
    }
  }

  /**
   * Asks the longest idle main chat of an account switch (`AgentFreshStart.handOff`) for its
   * handoff turn, on the account its conversation ran on, whatever the `autoHandoff` settings
   * say. Returns whether one queued it. A chat whose handoff cannot run or fails is not asked
   * again (a failed handoff turn is the chat's last turn): its next turn starts fresh.
   */
  async #switchHandoff(settings: Settings, unavailable: Set<string>): Promise<boolean> {
    const { repos, clock, logger } = this.#d;
    const now = Date.parse(clock.now());
    const due = await repos.agents.listFreshHandoffDue();
    const keys = new Set(due.map((a) => `${a.id}@${a.lastActivityAt ?? ''}`));
    this.#switchAsked = new Set([...this.#switchAsked].filter((key) => keys.has(key)));
    for (const agent of due) {
      const endedAt = agent.lastActivityAt;
      if (endedAt === null) continue;
      const key = `${agent.id}@${endedAt}`;
      if (this.#switchAsked.has(key)) continue;
      if (this.#unavailable.has(key)) {
        unavailable.add(key);
        continue;
      }
      try {
        if (await this.#d.handoffAccountFull?.(agent)) {
          await this.#d.dropSwitchHandoff?.(agent.id);
          continue;
        }
        const answer = await this.#d.handoff(agent.id, {
          messageId: newMessageId(),
          text: handoffInstruction(settings, false, true),
          afterActivityAt: endedAt,
          notAfter: toTimestamp(new Date(now + SWITCH_WINDOW_MS)),
        });
        if (answer === 'unavailable') unavailable.add(key);
        if (answer === 'queued') {
          this.#switchAsked.add(key);
          return true;
        }
      } catch (err) {
        logger.warn({ err, agentId: agent.id }, 'asking for a handoff to another account failed');
      }
    }
    return false;
  }
}
