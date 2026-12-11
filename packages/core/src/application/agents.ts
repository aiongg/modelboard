import {
  defaultItemSize,
  DEFAULT_AGENT_TITLE,
  PEER_REPLY_MAX,
  pickupTitle,
  titleMatches,
} from '@modelboard/shared';
import type {
  Account,
  AccountName,
  Agent,
  AgentId,
  AgentPendingPickup,
  BoardItem,
  ChatActivity,
  ClosedChat,
  CreateAgentInput,
  ItemId,
  OpenAgentWindowInput,
  PeerAgent,
  PeerAgentDetail,
  PickupSnapshot,
  PickUpAgentInput,
  Settings,
  Timestamp,
  UpdateAgentPatch,
  Workspace,
  WorkspaceId,
} from '@modelboard/shared';
import { buildAgent, changesRuntimeConfig } from '../domain/agent.ts';
import { buildAgentItem, nextZ } from '../domain/board-item.ts';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import type { AccountDirectory } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';
import { buildPickupContext } from './pickup.ts';

/** Where a new agent and its window go; both ids come from the client. */
type WindowInput = Pick<CreateAgentInput, 'agentId' | 'itemId' | 'x' | 'y' | 'width' | 'height'>;

type NewAgentFields = Pick<Agent, 'title' | 'model' | 'effort' | 'account' | 'parentAgentId'>;

const summary = ({ agentId, itemId, title }: PickupSnapshot): AgentPendingPickup => ({
  agentId,
  itemId,
  title,
});

const peerAgent = (agent: Agent, workspace: Workspace | undefined): PeerAgent => ({
  id: agent.id,
  title: agent.title,
  status: agent.status,
  workspaceId: agent.workspaceId,
  folder: workspace?.path ?? '',
  lastActivityAt: agent.lastActivityAt,
});

/** The settings' default account, else the active one; null when neither is known. */
export const resolveDefaultAccount = async (
  settings: Settings,
  accounts: AccountDirectory,
): Promise<AccountName | null> => {
  if (settings.defaultAccount !== null) return settings.defaultAccount;
  const list: Account[] = await accounts.list();
  return list.find((a) => a.active)?.name ?? null;
};

export const makeAgentUseCases = ({
  repos,
  tx,
  clock,
  events,
  accounts,
  chatSearch,
  transcripts,
}: CoreDeps) => {
  /** Inserts the agent and its window unless the agent exists; publishes what it inserted. */
  const createWithWindow = async (
    workspaceId: WorkspaceId,
    input: WindowInput,
    fields: NewAgentFields,
    pendingPickup: PickupSnapshot | null = null,
  ): Promise<{ agent: Agent; item: BoardItem; created: boolean }> => {
    const result = await tx.run(async (r) => {
      const [existingAgent, existingItem, board, settings] = await Promise.all([
        r.agents.findById(input.agentId),
        r.items.findById(input.itemId),
        r.boards.findByWorkspace(workspaceId),
        r.settings.get(),
      ]);
      if (existingAgent) {
        const item = existingItem?.item;
        if (
          existingAgent.workspaceId !== workspaceId ||
          item?.kind !== 'agent' ||
          item.data.agentId !== existingAgent.id
        ) {
          throw new ConflictError('agent', input.agentId, 'id already used for another window');
        }
        return { agent: existingAgent, item, created: false };
      }
      if (existingItem) throw new ConflictError('item', input.itemId, 'id already used');
      if (!board) throw new NotFoundError('workspace', workspaceId);
      const now = clock.now();
      const agent: Agent = {
        ...buildAgent({ id: input.agentId, workspaceId, ...fields }, now),
        pendingPickup: pendingPickup && summary(pendingPickup),
      };
      const size = defaultItemSize('agent', settings.windowSize);
      const item = buildAgentItem(
        board.id,
        input.itemId,
        agent.id,
        {
          x: input.x,
          y: input.y,
          width: input.width ?? size.width,
          height: input.height ?? size.height,
        },
        nextZ(await r.items.maxZ(board.id)),
        now,
      );
      await r.agents.insert(agent, pendingPickup);
      await r.items.insert(item);
      return { agent, item, created: true };
    });
    if (result.created) {
      events.publish(workspaceId, { type: 'agent.upserted', agent: result.agent });
      events.publish(workspaceId, { type: 'board.item_upserted', item: result.item });
    }
    return result;
  };

  /** The old chat as it is now, with a context built from its transcript. */
  const snapshotOf = async (from: Agent, fromItemId: ItemId | null): Promise<PickupSnapshot> => {
    const { context, firstRequest } = await buildPickupContext(transcripts, from, fromItemId);
    return { agentId: from.id, itemId: fromItemId, title: from.title, context, firstRequest };
  };

  /**
   * What the first message of `agent` carries: the pickup stored when it was made, or one built
   * anew when the old chat had a turn since or its window changed. An old chat that is gone
   * leaves the stored one.
   */
  const currentPickup = async (agent: Agent, stored: PickupSnapshot): Promise<PickupSnapshot> => {
    const [from, fromItem] = await Promise.all([
      repos.agents.findById(stored.agentId),
      repos.items.findByAgent(stored.agentId),
    ]);
    if (!from) return stored;
    const fromItemId = fromItem?.item.id ?? null;
    const since = (at: Timestamp | null) => at !== null && at > agent.createdAt;
    const changed =
      fromItemId !== stored.itemId || since(from.lastActivityAt) || since(from.turnStartedAt);
    return changed ? snapshotOf(from, fromItemId) : stored;
  };

  /** Stores the pickup the agent waits on, or clears it, and publishes the agent. */
  const setPendingPickup = async (
    id: AgentId,
    pickup: PickupSnapshot | null,
    when: (current: PickupSnapshot | null) => boolean,
  ): Promise<{ agent: Agent; previous: PickupSnapshot | null } | null> => {
    const result = await tx.run(async (r) => {
      const [agent, previous] = await Promise.all([
        r.agents.findById(id),
        r.agents.findPendingPickup(id),
      ]);
      if (!agent) throw new NotFoundError('agent', id);
      if (!when(previous)) return null;
      const now = clock.now();
      await r.agents.setPendingPickup(id, pickup, now);
      const updated = { ...agent, pendingPickup: pickup && summary(pickup), updatedAt: now };
      return { agent: updated, previous };
    });
    if (result) {
      events.publish(result.agent.workspaceId, { type: 'agent.upserted', agent: result.agent });
    }
    return result;
  };

  return {
    getAgent: async (id: AgentId): Promise<Agent> => {
      const agent = await repos.agents.findById(id);
      if (!agent) throw new NotFoundError('agent', id);
      return agent;
    },

    /**
     * Creates an agent and its window. Idempotent on agentId: a repeat returns the stored agent
     * and item.
     */
    createAgent: async (
      workspaceId: WorkspaceId,
      input: CreateAgentInput,
    ): Promise<{ agent: Agent; item: BoardItem; created: boolean }> => {
      const settings = await repos.settings.get();
      return createWithWindow(workspaceId, input, {
        title: input.title ?? DEFAULT_AGENT_TITLE,
        model: input.model ?? settings.defaultModel,
        effort: input.effort ?? settings.defaultEffort,
        account: input.account ?? (await resolveDefaultAccount(settings, accounts)),
        parentAgentId: null,
      });
    },

    /**
     * Opens a new chat to pick up from `fromId`: an agent with the same model, effort and account,
     * in a window placed by the client. The chat waits on the pickup, with the old chat's context
     * as it is now, until `takePickup`. A repeat (same agentId) succeeds, also after the new
     * chat's window was closed or its first message went, and changes nothing.
     *
     * `pickup` is the context to send now with the message of an earlier release's client
     * (`input.messageId`), which then does not wait; built anew on a repeat.
     */
    pickUp: async (
      fromId: AgentId,
      input: PickUpAgentInput,
    ): Promise<{
      agent: Agent;
      item: BoardItem | null;
      created: boolean;
      pickup: PickupSnapshot | null;
    }> => {
      const [from, fromItem, existing] = await Promise.all([
        repos.agents.findById(fromId),
        repos.items.findByAgent(fromId),
        repos.agents.findById(input.agentId),
      ]);
      if (!from) throw new NotFoundError('agent', fromId);
      const fromItemId = fromItem?.item.id ?? null;
      const sendsNow = input.messageId !== undefined;
      if (existing?.parentAgentId === from.id && existing.workspaceId === from.workspaceId) {
        const window = await repos.items.findByAgent(existing.id);
        const pickup = sendsNow ? await snapshotOf(from, fromItemId) : null;
        return { agent: existing, item: window?.item ?? null, created: false, pickup };
      }
      // Built before anything is stored, so a failure here leaves no empty chat behind.
      const pickup = await snapshotOf(from, fromItemId);
      const created = await createWithWindow(
        from.workspaceId,
        input,
        {
          title: pickupTitle(from.title),
          model: from.model,
          effort: from.effort,
          account: from.account,
          parentAgentId: from.id,
        },
        sendsNow ? null : pickup,
      );
      return { ...created, pickup: sendsNow ? pickup : null };
    },

    /**
     * Takes the pickup the agent waits on, for the message that starts it; null when it waits on
     * none. Taken before the message goes, so two messages never both carry it: if sending
     * fails, the caller gives `stored` back with `restorePickup`.
     */
    takePickup: async (
      id: AgentId,
    ): Promise<{ pickup: PickupSnapshot; stored: PickupSnapshot } | null> => {
      const taken = await setPendingPickup(id, null, (current) => current !== null);
      const stored = taken?.previous;
      if (!taken || !stored) return null;
      try {
        return { pickup: await currentPickup(taken.agent, stored), stored };
      } catch (err) {
        await setPendingPickup(id, stored, (current) => current === null);
        throw err;
      }
    },

    /** Gives back a pickup whose message could not be sent, so the chat waits on it again. */
    restorePickup: async (id: AgentId, stored: PickupSnapshot): Promise<void> => {
      await setPendingPickup(id, stored, (current) => current === null);
    },

    /** `runtimeConfigChanged`: the agent host must reload the agent (model, effort or account). */
    updateAgent: async (
      id: AgentId,
      patch: UpdateAgentPatch,
    ): Promise<{ agent: Agent; runtimeConfigChanged: boolean }> => {
      const result = await tx.run(async (r) => {
        const existing = await r.agents.findById(id);
        if (!existing) throw new NotFoundError('agent', id);
        const fields = {
          title: patch.title ?? existing.title,
          model: patch.model ?? existing.model,
          effort: patch.effort ?? existing.effort,
          account: patch.account === undefined ? existing.account : patch.account,
        };
        const now = clock.now();
        await r.agents.updateConfig(id, fields, now);
        return {
          agent: { ...existing, ...fields, updatedAt: now },
          runtimeConfigChanged: changesRuntimeConfig(existing, fields),
        };
      });
      events.publish(result.agent.workspaceId, { type: 'agent.upserted', agent: result.agent });
      return result;
    },

    /** Agents with a window, as agents on other machines see them. */
    listForPeers: async (): Promise<PeerAgent[]> => {
      const [agents, workspaces] = await Promise.all([
        repos.agents.listWithWindow(),
        repos.workspaces.list(),
      ]);
      const byId = new Map(workspaces.map((w) => [w.id, w]));
      return agents.map((agent) => peerAgent(agent, byId.get(agent.workspaceId)));
    },

    /**
     * An agent's status and last reply, as another agent reads them. Only agents with a window,
     * as `listForPeers` shows them: a closed chat is the user's to reopen.
     */
    readForPeer: async (id: AgentId): Promise<PeerAgentDetail> => {
      const [agent, window] = await Promise.all([
        repos.agents.findById(id),
        repos.items.findByAgent(id),
      ]);
      if (!agent || !window) throw new NotFoundError('agent', id);
      const [workspace, replies] = await Promise.all([
        repos.workspaces.findById(agent.workspaceId),
        transcripts.listRecent(id, 1, ['assistant_text']),
      ]);
      const reply = replies[0];
      return {
        ...peerAgent(agent, workspace),
        lastReply: reply?.kind === 'assistant_text' ? reply.text.slice(0, PEER_REPLY_MAX) : null,
      };
    },

    /** The chats of every workspace whose activity the browser shows: see `listActivity`. */
    listChatActivity: (): Promise<ChatActivity[]> => repos.agents.listActivity(),

    /**
     * The workspace's agents without a window, newest activity first. A query keeps those whose
     * title has every word or whose transcript matches in the chat search.
     */
    listClosedChats: async (workspaceId: WorkspaceId, query = ''): Promise<ClosedChat[]> => {
      const workspace = await repos.workspaces.findById(workspaceId);
      if (!workspace) throw new NotFoundError('workspace', workspaceId);
      const q = query.trim();
      const [closed, hits] = await Promise.all([
        repos.agents.listClosedByWorkspace(workspaceId),
        q === '' ? Promise.resolve([]) : chatSearch.search(workspace.path, q),
      ]);
      const snippets = new Map<string, string>();
      for (const hit of hits) {
        if (!snippets.has(hit.claudeSessionId)) snippets.set(hit.claudeSessionId, hit.snippet);
      }
      return closed.flatMap((agent) => {
        const snippet =
          agent.claudeSessionId === null ? undefined : snippets.get(agent.claudeSessionId);
        if (snippet === undefined && !titleMatches(agent.title, q)) return [];
        return [{ agent, snippet: snippet ?? null }];
      });
    },

    /**
     * Puts a closed chat's window back on its workspace's board. Idempotent on itemId; an agent
     * that has another window is a conflict, so it never gets two.
     */
    openWindow: async (
      agentId: AgentId,
      input: OpenAgentWindowInput,
    ): Promise<{ item: BoardItem; created: boolean }> => {
      const result = await tx.run(async (r) => {
        const [agent, existingItem, window, settings] = await Promise.all([
          r.agents.findById(agentId),
          r.items.findById(input.itemId),
          r.items.findByAgent(agentId),
          r.settings.get(),
        ]);
        if (!agent) throw new NotFoundError('agent', agentId);
        if (existingItem) {
          const item = existingItem.item;
          if (item.kind !== 'agent' || item.data.agentId !== agentId) {
            throw new ConflictError('item', input.itemId, 'id already used');
          }
          return { item, created: false, workspaceId: agent.workspaceId };
        }
        if (window) throw new ConflictError('agent', agentId, 'the agent already has a window');
        const board = await r.boards.findByWorkspace(agent.workspaceId);
        if (!board) throw new NotFoundError('workspace', agent.workspaceId);
        const size = defaultItemSize('agent', settings.windowSize);
        const item = buildAgentItem(
          board.id,
          input.itemId,
          agentId,
          {
            x: input.x,
            y: input.y,
            width: input.width ?? size.width,
            height: input.height ?? size.height,
          },
          nextZ(await r.items.maxZ(board.id)),
          clock.now(),
        );
        await r.items.insert(item);
        return { item, created: true, workspaceId: agent.workspaceId };
      });
      if (result.created) {
        events.publish(result.workspaceId, { type: 'board.item_upserted', item: result.item });
      }
      return { item: result.item, created: result.created };
    },
  };
};

export type AgentUseCases = ReturnType<typeof makeAgentUseCases>;
