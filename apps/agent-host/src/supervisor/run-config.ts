import type { AgentUseCases, Repositories } from '@modelboard/core';
import type { Agent, AgentId, Effort, InternalConfigInput, ModelId } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { HostEventBus } from '../link/event-bus.ts';

/** Statuses of an agent whose turn is under way: a config change waits for its end. */
const IN_TURN: ReadonlySet<Agent['status']> = new Set(['running', 'awaiting_permission']);

/** Checks the row too, for an end of turn whose event came before the wait started. */
const POLL_MS = 30_000;
/** A turn that runs longer gets the change anyway. */
const WAIT_MAX_MS = 6 * 60 * 60_000;

export interface RunConfigDeps {
  agents: Pick<AgentUseCases, 'updateAgent'>;
  repos: Pick<Repositories, 'agents'>;
  bus: Pick<HostEventBus, 'subscribe'>;
  /** The supervisor's reload: the worker applies the change and writes the chat's line. */
  reloadConfig: (agentId: AgentId, input: InternalConfigInput) => Promise<void>;
  logger: Logger;
}

export interface RunConfigPatch {
  model?: ModelId | undefined;
  effort?: Effort | undefined;
}

const settingsOf = ({ model, effort, account }: Agent) => ({ model, effort, account });

/**
 * An agent's model and effort changed by another agent (`task_update`), as the owner's picker
 * changes them: the row now, and the reload once a running turn is over, so that turn keeps its
 * model and the next one starts on the new config.
 */
export class RunConfigChanges {
  readonly #d: RunConfigDeps;
  readonly #waits = new Set<() => void>();

  constructor(deps: RunConfigDeps) {
    this.#d = deps;
  }

  /** Whether the row changed; false when it already had these values. */
  async change(agentId: AgentId, patch: RunConfigPatch): Promise<boolean> {
    const { agent, before, runtimeConfigChanged } = await this.#d.agents.updateAgent(agentId, {
      ...(patch.model !== undefined && { model: patch.model }),
      ...(patch.effort !== undefined && { effort: patch.effort }),
    });
    if (!runtimeConfigChanged) return false;
    const input = { before: settingsOf(before), after: settingsOf(agent) };
    await this.#afterTurn(agentId, () => this.#d.reloadConfig(agentId, input));
    return true;
  }

  /** Drops the waits; their changes apply when the agent's next turn reads its row. */
  close(): void {
    for (const stop of this.#waits) stop();
    this.#waits.clear();
  }

  /** Runs `then` now when the agent has no turn under way; else, in the background, after it. */
  async #afterTurn(agentId: AgentId, then: () => Promise<void>): Promise<void> {
    const { bus, repos, logger } = this.#d;
    const inTurn = (agent: Agent | undefined) => agent !== undefined && IN_TURN.has(agent.status);
    let finish: (() => void) | null = null;
    const unsubscribe = bus.subscribe((e) => {
      if (!('event' in e) || e.event.type !== 'agent.upserted') return;
      if (e.event.agent.id === agentId && !inTurn(e.event.agent)) finish?.();
    });
    // Read after subscribing: a turn that ends from here on is seen by one or the other.
    if (!inTurn(await repos.agents.findById(agentId))) {
      unsubscribe();
      await then();
      return;
    }
    const deadline = Date.now() + WAIT_MAX_MS;
    const poll = setInterval(() => {
      repos.agents
        .findById(agentId)
        .then((agent) => {
          if (!inTurn(agent) || Date.now() >= deadline) finish?.();
        })
        .catch((err: unknown) => {
          logger.warn({ err, agentId }, 'reading an agent for its config change failed');
        });
    }, POLL_MS);
    poll.unref();
    const stop = (): void => {
      this.#waits.delete(stop);
      unsubscribe();
      clearInterval(poll);
    };
    this.#waits.add(stop);
    finish = () => {
      if (!this.#waits.has(stop)) return;
      stop();
      then().catch((err: unknown) => {
        logger.warn({ err, agentId }, 'applying a model or effort change after the turn failed');
      });
    };
  }
}
