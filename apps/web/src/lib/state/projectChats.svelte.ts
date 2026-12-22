import {
  DEFAULT_AGENT_TITLE,
  EMPTY_USAGE,
  forkTitle,
  newAgentId,
  newRewindId,
  pickupTitle,
  type Agent,
  type AgentId,
  type EntryId,
  type Settings,
  type ProjectId,
} from '@modelboard/shared';
import { nowTimestamp } from '../core/clock.ts';
import { forkDraft } from '../core/fork.ts';
import type { SaveQueue } from '../sync/saveQueue.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';

/** Defaults a new agent starts with; the server fills in what is missing. */
export type AgentDefaults = Pick<Settings, 'defaultModel' | 'defaultEffort' | 'defaultAccount'>;

interface ProjectChatsDeps {
  readonly projectId: ProjectId;
  readonly queue: SaveQueue;
  readonly agents: AgentsStore;
}

/**
 * Chats of one project: new ones started by the user, picking up from or forking another chat,
 * and rewinds of a chat to one of the owner's messages.
 */
export class ProjectChats {
  readonly #deps: ProjectChatsDeps;

  constructor(deps: ProjectChatsDeps) {
    this.#deps = deps;
  }

  /** Starts a chat with the defaults and returns its id. */
  createChat(defaults: AgentDefaults): AgentId {
    const agent = this.#addLocalAgent({
      title: DEFAULT_AGENT_TITLE,
      model: defaults.defaultModel,
      effort: defaults.defaultEffort,
      account: defaults.defaultAccount,
      parentAgentId: null,
    });
    this.#deps.queue.enqueue({
      kind: 'createAgent',
      projectId: this.#deps.projectId,
      input: {
        agentId: agent.id,
        model: agent.model,
        effort: agent.effort,
        ...(agent.account !== null && { account: agent.account }),
      },
    });
    return agent.id;
  }

  /**
   * Opens a new chat with `fromAgentId`'s task, role, model, effort and account, waiting on the
   * pickup until the user continues, and moves the old chat's composer text and attachments
   * into its composer. Returns the new chat's id.
   */
  pickUp(fromAgentId: AgentId): AgentId | null {
    const { agents } = this.#deps;
    const from = agents.get(fromAgentId);
    if (!from) return null;
    const agent = this.#addLocalAgent({
      title: pickupTitle(from),
      model: from.model,
      effort: from.effort,
      account: from.account,
      parentAgentId: from.id,
      taskId: from.taskId,
      role: from.role,
      pendingPickup: { agentId: from.id, itemId: null, title: from.title, fork: false },
    });
    agents.addToDraft(agent.id, agents.takeDraft(fromAgentId));
    this.#deps.queue.enqueue({
      kind: 'pickUpAgent',
      projectId: this.#deps.projectId,
      fromAgentId,
      input: { agentId: agent.id },
      agent,
    });
    return agent.id;
  }

  /**
   * Opens a new chat in `fromAgentId`'s task with its model, effort and account, holding its
   * conversation up to just before the owner's message `entryId`, and puts that message's text
   * and attachments in its composer. Returns the new chat's id.
   */
  fork(fromAgentId: AgentId, entryId: EntryId): AgentId | null {
    const { agents } = this.#deps;
    const from = agents.get(fromAgentId);
    const entry = agents.entries.get(fromAgentId)?.find((e) => e.id === entryId);
    if (!from || entry?.kind !== 'user_message') return null;
    const agent = this.#addLocalAgent({
      title: forkTitle(from.title),
      model: from.model,
      effort: from.effort,
      account: from.account,
      parentAgentId: from.id,
      taskId: from.taskId,
      role: from.role,
      forkedFrom: { agentId: from.id, entryId, title: from.title, at: entry.createdAt },
      pendingPickup: { agentId: from.id, itemId: null, title: from.title, fork: true },
    });
    agents.awaitFork(agent.id);
    agents.addToDraft(agent.id, forkDraft(entry));
    this.#deps.queue.enqueue({
      kind: 'forkAgent',
      projectId: this.#deps.projectId,
      fromAgentId,
      input: { agentId: agent.id, entryId },
      agent,
    });
    return agent.id;
  }

  /**
   * Drops the owner's message `entryId` and everything after it from the chat at once, puts the
   * message back in the composer, and queues the rewind. False when the message can't be
   * rewound to.
   */
  rewind(agentId: AgentId, entryId: EntryId): boolean {
    const rewindId = newRewindId();
    const fromSeq = this.#deps.agents.rewind(agentId, rewindId, entryId);
    if (fromSeq === null) return false;
    this.#deps.queue.enqueue({
      kind: 'rewindAgent',
      agentId,
      input: { rewindId, entryId },
      fromSeq,
    });
    return true;
  }

  /**
   * Pickups and forks of this project the server has not confirmed, e.g. queued before a
   * reload: shows their chat, and the message of a pickup an earlier release saved.
   */
  restorePickups(): void {
    const { agents } = this.#deps;
    for (const op of this.#deps.queue.pendingOps()) {
      if (op.kind !== 'pickUpAgent' && op.kind !== 'forkAgent') continue;
      if (op.projectId !== this.#deps.projectId) continue;
      if (op.kind === 'forkAgent') {
        if (!agents.get(op.agent.id)) agents.addLocal(op.agent);
        continue;
      }
      if (!agents.get(op.agent.id)) {
        // An earlier release saved the agent without `pendingPickup` and `forkedFrom`.
        agents.addLocal({
          ...op.agent,
          pendingPickup: op.agent.pendingPickup ?? null,
          forkedFrom: op.agent.forkedFrom ?? null,
        });
      }
      const { messageId, text = '', attachments = [] } = op.input;
      if (messageId !== undefined) {
        agents.showOutgoing(op.agent.id, {
          id: messageId,
          text,
          createdAt: op.agent.createdAt,
          attachments,
          state: 'sending',
          ...(op.pickedUpFrom && { pickedUpFrom: op.pickedUpFrom }),
        });
      }
    }
  }

  #addLocalAgent(
    fields: Pick<Agent, 'title' | 'model' | 'effort' | 'account' | 'parentAgentId'> &
      Partial<Pick<Agent, 'pendingPickup' | 'forkedFrom' | 'taskId' | 'role'>>,
  ): Agent {
    const now = nowTimestamp();
    const agent: Agent = {
      id: newAgentId(),
      projectId: this.#deps.projectId,
      taskId: null,
      role: null,
      pendingPickup: null,
      forkedFrom: null,
      rewinds: [],
      freshStart: null,
      closedAt: null,
      ...fields,
      claudeSessionId: null,
      status: 'idle',
      turnStartedAt: null,
      backgroundJobs: 0,
      backgroundTasks: [],
      waitingPrompts: 0,
      lastActivityAt: null,
      usage: EMPTY_USAGE,
      context: null,
      handoff: null,
      createdAt: now,
      updatedAt: now,
    };
    this.#deps.agents.addLocal(agent);
    return agent;
  }
}
