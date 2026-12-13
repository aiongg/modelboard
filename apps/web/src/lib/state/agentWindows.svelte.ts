import {
  byRecentActivity,
  DEFAULT_AGENT_TITLE,
  EMPTY_USAGE,
  newAgentId,
  newItemId,
  pickupTitle,
  placeRightOf,
  type Agent,
  type AgentId,
  type AgentItem,
  type Board,
  type ClosedChat,
  type ItemId,
  type Rect,
  type Settings,
  type ProjectId,
  NOT_A_CARD,
} from '@modelboard/shared';
import { nowTimestamp } from '../core/clock.ts';
import type { BoardGateway } from '../ports/boardGateway.ts';
import type { SaveQueue } from '../sync/saveQueue.ts';
import type { AgentsStore } from './agentsStore.svelte.ts';
import type { BoardItems } from './boardItems.svelte.ts';

/** Defaults a new agent starts with; the server fills in what is missing. */
export type AgentDefaults = Pick<Settings, 'defaultModel' | 'defaultEffort' | 'defaultAccount'>;

interface AgentWindowsDeps {
  readonly projectId: ProjectId;
  readonly gateway: BoardGateway;
  readonly queue: SaveQueue;
  readonly agents: AgentsStore;
  readonly items: BoardItems;
}

/** A board's chats and their windows: new agents, pickups, closed chats opened again. */
export class AgentWindows {
  /** This project's chats, newest activity first; a closed one has no window. */
  readonly chats: { readonly agent: Agent; readonly closed: boolean }[] = $derived.by(() => {
    const windowed: AgentId[] = this.#deps.items
      .list()
      .flatMap((item) => (item.kind === 'agent' ? [item.data.agentId] : []));
    return byRecentActivity(
      [...this.#deps.agents.agents.values()].filter((a) => a.projectId === this.#deps.projectId),
    ).map((agent) => ({ agent, closed: !windowed.includes(agent.id) }));
  });

  readonly #deps: AgentWindowsDeps;

  constructor(deps: AgentWindowsDeps) {
    this.#deps = deps;
  }

  /** Creates an agent and its window at `rect` (already snapped) and returns the window id. */
  createAgent(rect: Rect, defaults: AgentDefaults): ItemId | null {
    const board = this.#deps.items.board;
    if (!board) return null;
    const { agent, item } = this.#addLocalAgent(board, rect, {
      title: DEFAULT_AGENT_TITLE,
      model: defaults.defaultModel,
      effort: defaults.defaultEffort,
      account: defaults.defaultAccount,
      parentAgentId: null,
    });
    this.#deps.queue.enqueue({
      kind: 'createAgent',
      itemId: item.id,
      projectId: this.#deps.projectId,
      input: {
        agentId: agent.id,
        itemId: item.id,
        ...rect,
        model: agent.model,
        effort: agent.effort,
        ...(agent.account !== null && { account: agent.account }),
      },
    });
    return item.id;
  }

  /**
   * Opens a new chat beside `fromAgentId`'s window with the same model, effort and account,
   * waiting on the pickup until the user continues, and moves the old chat's composer text and
   * attachments into its composer. Returns the new window's id.
   */
  pickUp(fromAgentId: AgentId): ItemId | null {
    const { items, agents } = this.#deps;
    const board = items.board;
    const from = agents.get(fromAgentId);
    if (!board || !from) return null;
    const fromItem = items.list().find((i) => i.kind === 'agent' && i.data.agentId === fromAgentId);
    const anchor = fromItem ?? { x: 0, y: 0, width: 0, height: 0 };
    const rect = placeRightOf(anchor, items.newWindowSize('agent'), items.list());
    const { agent, item } = this.#addLocalAgent(board, rect, {
      title: pickupTitle(from.title),
      model: from.model,
      effort: from.effort,
      account: from.account,
      parentAgentId: from.id,
      pendingPickup: { agentId: from.id, itemId: fromItem?.id ?? null, title: from.title },
    });
    agents.addToDraft(agent.id, agents.takeDraft(fromAgentId));
    this.#deps.queue.enqueue({
      kind: 'pickUpAgent',
      itemId: item.id,
      projectId: this.#deps.projectId,
      fromAgentId,
      input: { agentId: agent.id, itemId: item.id, ...rect },
      agent,
    });
    return item.id;
  }

  /**
   * Pickups of this board the server has not confirmed, e.g. queued before a reload: shows their
   * window, unless it is being closed, and the message of one an earlier release saved.
   */
  restorePickups(board: Board): void {
    const { items, agents } = this.#deps;
    const ops = this.#deps.queue.pendingOps();
    const closing = ops.flatMap((o) => (o.kind === 'deleteItem' ? [o.itemId] : []));
    for (const op of ops) {
      if (op.kind !== 'pickUpAgent' || op.projectId !== this.#deps.projectId) continue;
      if (!agents.get(op.agent.id)) {
        // An earlier release saved the agent without `pendingPickup`.
        agents.addLocal({ ...op.agent, pendingPickup: op.agent.pendingPickup ?? null });
      }
      if (!closing.includes(op.itemId) && !items.items.has(op.itemId)) {
        const { x, y, width, height } = op.input;
        const size = items.newWindowSize('agent');
        items.items.set(op.itemId, {
          id: op.itemId,
          boardId: board.id,
          kind: 'agent',
          ...NOT_A_CARD,
          x,
          y,
          width: width ?? size.width,
          height: height ?? size.height,
          z: items.maxZ + 1,
          createdAt: op.agent.createdAt,
          updatedAt: op.agent.createdAt,
          data: { agentId: op.agent.id },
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

  /**
   * Puts a closed chat's window back at `rect` (already snapped) and returns its id. An agent
   * that has a window keeps it: its id is returned instead. `itemId` reuses the closed window's
   * id, so the write waits behind the close in that window's queue.
   */
  reopenAgent(agentId: AgentId, rect: Rect, itemId: ItemId = newItemId()): ItemId | null {
    const { items } = this.#deps;
    const board = items.board;
    if (!board) return null;
    const existing = items.list().find((i) => i.kind === 'agent' && i.data.agentId === agentId);
    if (existing) return existing.id;
    const now = nowTimestamp();
    const item: AgentItem = {
      id: itemId,
      boardId: board.id,
      kind: 'agent',
      ...NOT_A_CARD,
      ...rect,
      z: items.maxZ + 1,
      createdAt: now,
      updatedAt: now,
      data: { agentId },
    };
    items.items.set(item.id, item);
    this.#deps.queue.enqueue({
      kind: 'openAgentWindow',
      itemId: item.id,
      agentId,
      input: { itemId: item.id, ...rect },
    });
    return item.id;
  }

  /** Closed chats whose title or messages match `query`, from the server. */
  searchClosedChats(query: string): Promise<ClosedChat[]> {
    return this.#deps.gateway.listClosedChats(this.#deps.projectId, query);
  }

  #addLocalAgent(
    board: Board,
    rect: Rect,
    fields: Pick<Agent, 'title' | 'model' | 'effort' | 'account' | 'parentAgentId'> &
      Partial<Pick<Agent, 'pendingPickup'>>,
  ): { agent: Agent; item: AgentItem } {
    const now = nowTimestamp();
    const agent: Agent = {
      id: newAgentId(),
      projectId: this.#deps.projectId,
      taskId: null,
      role: null,
      pendingPickup: null,
      ...fields,
      claudeSessionId: null,
      status: 'idle',
      turnStartedAt: null,
      lastActivityAt: null,
      usage: EMPTY_USAGE,
      context: null,
      handoff: null,
      createdAt: now,
      updatedAt: now,
    };
    const item: AgentItem = {
      id: newItemId(),
      boardId: board.id,
      kind: 'agent',
      ...NOT_A_CARD,
      ...rect,
      z: this.#deps.items.maxZ + 1,
      createdAt: now,
      updatedAt: now,
      data: { agentId: agent.id },
    };
    this.#deps.agents.addLocal(agent);
    this.#deps.items.items.set(item.id, item);
    return { agent, item };
  }
}
