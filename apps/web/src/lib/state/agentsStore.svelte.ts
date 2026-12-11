import type { Agent, AgentEntry, AgentId, EntryId } from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';

/** Text an agent is streaming into an entry that is not stored yet. */
export interface LiveDelta {
  readonly entryId: EntryId;
  readonly kind: 'text' | 'thinking';
  readonly text: string;
}

/**
 * Agents of every loaded workspace, their transcript entries and live partial text. The server
 * owns agents (the host writes their runtime state), so server versions always win over the
 * optimistic copy made when an agent is created here.
 */
export class AgentsStore {
  readonly agents = new SvelteMap<AgentId, Agent>();
  /** Transcript entries per agent, in `seq` order. */
  readonly entries = new SvelteMap<AgentId, AgentEntry[]>();
  readonly deltas = new SvelteMap<AgentId, LiveDelta>();

  readonly #optimistic = new SvelteSet<AgentId>();

  get(id: AgentId): Agent | undefined {
    return this.agents.get(id);
  }

  /** An agent created on this device, shown until the server's version arrives. */
  addLocal(agent: Agent): void {
    this.agents.set(agent.id, agent);
    this.#optimistic.add(agent.id);
  }

  /** Applies a server version unless a newer one is already here. */
  upsert(agent: Agent): void {
    const current = this.agents.get(agent.id);
    const optimistic = this.#optimistic.delete(agent.id);
    if (current && !optimistic && current.updatedAt > agent.updatedAt) return;
    this.agents.set(agent.id, agent);
  }

  applyEntry(entry: AgentEntry): void {
    const list = this.entries.get(entry.agentId) ?? [];
    const index = list.findIndex((e) => e.id === entry.id);
    const next =
      index === -1
        ? [...list, entry].sort((a, b) => a.seq - b.seq)
        : list.map((e, i) => (i === index ? entry : e));
    this.entries.set(entry.agentId, next);
    if (this.deltas.get(entry.agentId)?.entryId === entry.id) this.deltas.delete(entry.agentId);
  }

  /** Appends a streamed chunk; a chunk for another entry starts over. */
  applyDelta(agentId: AgentId, delta: LiveDelta): void {
    const current = this.deltas.get(agentId);
    const text = current?.entryId === delta.entryId ? current.text + delta.text : delta.text;
    this.deltas.set(agentId, { ...delta, text });
  }

  /** Highest stored `seq` for the agent, 0 when none is loaded. */
  lastSeq(agentId: AgentId): number {
    return this.entries.get(agentId)?.at(-1)?.seq ?? 0;
  }
}
