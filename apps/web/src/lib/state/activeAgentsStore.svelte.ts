import { newMessageId } from '@modelboard/shared';
import type { ActiveAgent, AgentId, MessageId } from '@modelboard/shared';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  HANDOFF_UNDO_MS,
  requestDue,
  requestSettled,
  type ContextGroupId,
  type HandoffRequest,
} from '../core/activeAgents.ts';
import type { ConnectActiveAgents } from '../ports/activeAgents.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';

export interface ActiveAgentsStoreOptions {
  readonly connect: ConnectActiveAgents;
  readonly storage: KeyedStorage<HandoffRequest>;
  /** Asks the agent for a handoff; keeps trying until the server has it. */
  readonly send: (agentId: AgentId, messageId: MessageId) => void;
  /** A request found too late to send still makes sense. */
  readonly onNotSent: (request: HandoffRequest) => void;
  readonly now?: () => number;
}

/**
 * The Agents screen: the agents active on every computer, while it is open, and the handoffs
 * asked for there. A request waits `HANDOFF_UNDO_MS` before it goes out; it is stored at once,
 * so leaving the screen or a reload in that time neither loses it nor sends it twice.
 */
export class ActiveAgentsStore {
  /** Null until the first list arrives; the last list stays after the screen closes. */
  agents = $state.raw<readonly ActiveAgent[] | null>(null);
  readonly requests = new SvelteMap<AgentId, HandoffRequest>();

  // How the screen was left, for coming back to it from an agent.
  details = $state(false);
  readonly folded = new SvelteSet<ContextGroupId>();
  scrollTop = 0;

  readonly #o: ActiveAgentsStoreOptions;
  readonly #now: () => number;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #timers = new Map<AgentId, ReturnType<typeof setTimeout>>();
  /** Requests that reached storage: one gone from there was undone in another tab. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #stored = new Set<MessageId>();

  constructor(options: ActiveAgentsStoreOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    for (const [id, request] of options.storage.loadAll()) {
      this.requests.set(id as AgentId, request);
      this.#stored.add(request.messageId);
    }
  }

  /** Follows the list until the returned function is called. */
  open(): () => void {
    const feed = this.#o.connect((agents) => {
      this.#show(agents);
    });
    return () => {
      feed.close();
    };
  }

  /** Takes up the requests a previous page left waiting. Needs a signed-in session. */
  resume(): void {
    for (const id of [...this.requests.keys()]) this.#follow(id);
  }

  /** The request that can still be undone, the latest first. */
  get undoable(): { readonly agentId: AgentId; readonly request: HandoffRequest } | null {
    let latest: { agentId: AgentId; request: HandoffRequest } | null = null;
    for (const [agentId, request] of this.requests) {
      if (!request.sent && request.askedAt >= (latest?.request.askedAt ?? 0)) {
        latest = { agentId, request };
      }
    }
    return latest;
  }

  ask(agent: Pick<ActiveAgent, 'id' | 'handoff'>, name: string): void {
    const request: HandoffRequest = {
      messageId: newMessageId(),
      name,
      askedAt: this.#now(),
      before: agent.handoff?.turnStartedAt ?? null,
      sent: false,
    };
    this.#save(agent.id, request);
    if (this.#inStorage(agent.id, request)) this.#stored.add(request.messageId);
    this.#follow(agent.id);
  }

  undo(agentId: AgentId): void {
    if (this.requests.get(agentId)?.sent === false) this.#drop(agentId);
  }

  /** Forgets a request that could not be delivered, so that it can be made again. */
  forget(agentId: AgentId): void {
    this.#drop(agentId);
  }

  #show(agents: readonly ActiveAgent[]): void {
    this.agents = agents;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup, not state
    const listed = new Map(agents.map((a) => [a.id, a]));
    for (const [id, request] of [...this.requests]) {
      const agent = listed.get(id);
      // One that left the list has handed off or was closed.
      if (agent ? requestSettled(request, agent, this.#now()) : request.sent) this.#drop(id);
    }
  }

  #follow(id: AgentId): void {
    const request = this.requests.get(id);
    if (!request || request.sent) return;
    const due = requestDue(request, this.#now());
    if (due.kind === 'wait') {
      clearTimeout(this.#timers.get(id));
      this.#timers.set(
        id,
        setTimeout(
          () => {
            this.#follow(id);
          },
          Math.min(due.ms, HANDOFF_UNDO_MS),
        ),
      );
      return;
    }
    if (this.#stored.has(request.messageId) && !this.#inStorage(id, request)) {
      this.#drop(id);
      return;
    }
    if (due.kind === 'stale') {
      this.#drop(id);
      this.#o.onNotSent(request);
      return;
    }
    this.#save(id, { ...request, sent: true });
    this.#o.send(id, request.messageId);
  }

  #inStorage(id: AgentId, request: HandoffRequest): boolean {
    return this.#o.storage
      .loadAll()
      .some(([key, saved]) => key === id && saved.messageId === request.messageId);
  }

  #save(id: AgentId, request: HandoffRequest): void {
    this.requests.set(id, request);
    this.#o.storage.save(id, request);
  }

  #drop(id: AgentId): void {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    this.requests.delete(id);
    this.#o.storage.remove(id);
  }
}
