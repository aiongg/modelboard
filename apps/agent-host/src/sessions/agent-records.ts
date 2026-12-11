import { NotFoundError } from '@modelboard/core';
import type { Clock, EventPublisher, Repositories } from '@modelboard/core';
import type {
  Agent,
  AgentEntry,
  AgentId,
  AgentRuntimeFields,
  AgentStatus,
  EntryId,
  Timestamp,
  WorkspaceId,
} from '@modelboard/shared';
import type { EntryContent } from '../runtime/agent-runtime.ts';

/** Statuses of a turn that has started; waiting in the queue is not part of the turn. */
const IN_TURN: ReadonlySet<AgentStatus> = new Set(['running', 'awaiting_permission']);

/**
 * The host's writes to agent rows and transcripts, each followed by its event. Writes for one
 * agent run one at a time, in call order, so entries keep the order the session produced them
 * and runtime updates never overwrite each other.
 */
export class AgentRecords {
  readonly #repos: Repositories;
  readonly #events: EventPublisher;
  readonly #clock: Clock;
  readonly #chains = new Map<AgentId, Promise<unknown>>();
  readonly #workspaces = new Map<AgentId, WorkspaceId>();

  constructor(repos: Repositories, events: EventPublisher, clock: Clock) {
    this.#repos = repos;
    this.#events = events;
    this.#clock = clock;
  }

  async get(id: AgentId): Promise<Agent> {
    const agent = await this.#repos.agents.findById(id);
    if (!agent) throw new NotFoundError('agent', id);
    this.#workspaces.set(id, agent.workspaceId);
    return agent;
  }

  /** Runs `work` after every earlier write for this agent has finished. */
  serial<T>(id: AgentId, work: () => Promise<T>): Promise<T> {
    const previous = this.#chains.get(id) ?? Promise.resolve();
    const next = previous.then(work, work);
    const settled = next.catch(() => undefined);
    this.#chains.set(id, settled);
    void settled.then(() => {
      if (this.#chains.get(id) === settled) this.#chains.delete(id);
    });
    return next;
  }

  /** Resolves when every queued write has finished. */
  async flush(): Promise<void> {
    while (this.#chains.size > 0) await Promise.all(this.#chains.values());
  }

  appendEntry(id: AgentId, entry: EntryContent): Promise<AgentEntry> {
    return this.serial(id, async () => {
      const workspaceId = await this.#workspaceOf(id);
      const stored = await this.#repos.entries.upsert({
        ...entry,
        agentId: id,
        createdAt: this.#clock.now(),
      });
      this.#events.publish(workspaceId, { type: 'agent.entry', entry: stored });
      return stored;
    });
  }

  notice(id: AgentId, text: string): Promise<AgentEntry> {
    return this.appendEntry(id, { id: crypto.randomUUID() as EntryId, kind: 'notice', text });
  }

  /**
   * Applies `change` to the current runtime fields and publishes the updated agent. A status that
   * enters a turn stamps `turnStartedAt`.
   */
  updateRuntime(
    id: AgentId,
    change: (agent: Agent, now: Timestamp) => Partial<AgentRuntimeFields>,
  ): Promise<Agent> {
    return this.serial(id, async () => {
      const agent = await this.get(id);
      const now = this.#clock.now();
      const next = { ...agent, ...change(agent, now), updatedAt: now };
      if (IN_TURN.has(next.status) && !IN_TURN.has(agent.status)) next.turnStartedAt = now;
      await this.#repos.agents.updateRuntime(id, next, next.updatedAt);
      this.#events.publish(agent.workspaceId, { type: 'agent.upserted', agent: next });
      return next;
    });
  }

  setStatus(id: AgentId, status: AgentStatus): Promise<Agent> {
    return this.updateRuntime(id, () => ({ status }));
  }

  /** Stores a generated title unless the agent was renamed, and publishes the agent if so. */
  setTitleIfDefault(id: AgentId, title: string): Promise<void> {
    return this.serial(id, async () => {
      const agent = await this.#repos.agents.setTitleIfDefault(id, title, this.#clock.now());
      if (agent) this.#events.publish(agent.workspaceId, { type: 'agent.upserted', agent });
    });
  }

  /** Publishes live partial text; never stored. */
  delta(id: AgentId, entryId: EntryId, kind: 'text' | 'thinking', text: string): void {
    const workspaceId = this.#workspaces.get(id);
    if (workspaceId === undefined) return;
    this.#events.publish(workspaceId, { type: 'agent.delta', agentId: id, entryId, kind, text });
  }

  async #workspaceOf(id: AgentId): Promise<WorkspaceId> {
    return this.#workspaces.get(id) ?? (await this.get(id)).workspaceId;
  }
}
