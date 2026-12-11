import type { Clock, Repositories } from '@modelboard/core';
import { handoffInstruction, newMessageId, toTimestamp } from '@modelboard/shared';
import type { AgentId, WorkerHandoffInput } from '@modelboard/shared';
import type { Logger } from 'pino';

const MINUTE = 60_000;

export interface HandoffSchedulerDeps {
  repos: Repositories;
  clock: Clock;
  /** Asks the agent's worker for a handoff turn; resolves to whether it queued one. */
  handoff: (agentId: AgentId, input: WorkerHandoffInput) => Promise<boolean>;
  logger: Logger;
  intervalMs?: number;
}

/**
 * Starts automatic handoff turns (the `autoHandoff` settings): every minute it finds open, idle
 * chats with a large context whose last turn ended at least `handoffAfterMinutes` ago, but less
 * than `coldAfterMinutes` (the prompt cache's lifetime), and was not itself a handoff, and asks
 * each one's worker for a handoff turn. It runs in the host because workers exit once their
 * agent is quiet; everything it needs is in the database, so after a restart the next sweep
 * picks up where the last host stopped.
 */
export class HandoffScheduler {
  readonly #d: HandoffSchedulerDeps;
  #timer: NodeJS.Timeout | null = null;
  #sweeping = false;
  /** `agentId@lastActivityAt` of the idle periods a handoff was queued for. */
  #queued = new Set<string>();

  constructor(deps: HandoffSchedulerDeps) {
    this.#d = deps;
  }

  start(): void {
    const run = (): void => {
      void this.sweep();
    };
    run();
    this.#timer = setInterval(run, this.#d.intervalMs ?? MINUTE);
    this.#timer.unref();
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Asks every chat that is due; returns how many queued a handoff turn this time. */
  async sweep(): Promise<number> {
    if (this.#sweeping) return 0;
    this.#sweeping = true;
    const { repos, clock, logger } = this.#d;
    try {
      const settings = await repos.settings.get();
      if (!settings.autoHandoff || settings.handoffAfterMinutes >= settings.coldAfterMinutes) {
        return 0;
      }
      const now = Date.parse(clock.now());
      const ttl = settings.coldAfterMinutes * MINUTE;
      const due = await repos.agents.listHandoffDue({
        endedBefore: toTimestamp(new Date(now - settings.handoffAfterMinutes * MINUTE)),
        endedAfter: toTimestamp(new Date(now - ttl)),
        minContextTokens: settings.coldContextTokens,
      });
      const queued = new Set<string>();
      let asked = 0;
      for (const agent of due) {
        const endedAt = agent.lastActivityAt;
        if (endedAt === null) continue;
        const key = `${agent.id}@${endedAt}`;
        if (this.#queued.has(key)) {
          // Queued earlier and dropped by the worker since (it could not start in time).
          queued.add(key);
          continue;
        }
        try {
          const ok = await this.#d.handoff(agent.id, {
            messageId: newMessageId(),
            text: handoffInstruction(settings),
            afterActivityAt: endedAt,
            notAfter: toTimestamp(new Date(Date.parse(endedAt) + ttl)),
          });
          if (ok) {
            queued.add(key);
            asked++;
          }
        } catch (err) {
          logger.warn({ err, agentId: agent.id }, 'asking for a handoff turn failed');
        }
      }
      this.#queued = queued;
      return asked;
    } catch (err) {
      logger.error({ err }, 'looking for chats due a handoff failed');
      return 0;
    } finally {
      this.#sweeping = false;
    }
  }
}
