import { DEFAULT_AGENT_TITLE, ENTRIES_PAGE_MAX, ITEM_KIND_SPECS } from '@modelboard/shared';
import type {
  Account,
  AccountName,
  Agent,
  AgentEntry,
  AgentId,
  BoardItem,
  CreateAgentInput,
  Settings,
  UpdateAgentPatch,
  WorkspaceId,
} from '@modelboard/shared';
import { buildAgent, changesRuntimeConfig } from '../domain/agent.ts';
import { buildAgentItem, nextZ } from '../domain/board-item.ts';
import { ConflictError, NotFoundError } from '../domain/errors.ts';
import type { AccountDirectory } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

/** The settings' default account, else the active one; null when neither is known. */
export const resolveDefaultAccount = async (
  settings: Settings,
  accounts: AccountDirectory,
): Promise<AccountName | null> => {
  if (settings.defaultAccount !== null) return settings.defaultAccount;
  const list: Account[] = await accounts.list();
  return list.find((a) => a.active)?.name ?? null;
};

export const makeAgentUseCases = ({ repos, tx, clock, events, accounts }: CoreDeps) => ({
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
    const account = input.account ?? (await resolveDefaultAccount(settings, accounts));
    const result = await tx.run(async (r) => {
      const [existingAgent, existingItem, board] = await Promise.all([
        r.agents.findById(input.agentId),
        r.items.findById(input.itemId),
        r.boards.findByWorkspace(workspaceId),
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
      const agent = buildAgent(
        {
          id: input.agentId,
          workspaceId,
          title: input.title ?? DEFAULT_AGENT_TITLE,
          model: input.model ?? settings.defaultModel,
          effort: input.effort ?? settings.defaultEffort,
          account,
          parentAgentId: null,
        },
        now,
      );
      const size = ITEM_KIND_SPECS.agent.defaultSize;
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
      await r.agents.insert(agent);
      await r.items.insert(item);
      return { agent, item, created: true };
    });
    if (result.created) {
      events.publish(workspaceId, { type: 'agent.upserted', agent: result.agent });
      events.publish(workspaceId, { type: 'board.item_upserted', item: result.item });
    }
    return result;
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

  /** Transcript entries after `afterSeq`, oldest first, one page at a time. */
  listEntries: async (id: AgentId, afterSeq: number): Promise<AgentEntry[]> => {
    const [agent, entries] = await Promise.all([
      repos.agents.findById(id),
      repos.entries.listAfter(id, afterSeq, ENTRIES_PAGE_MAX),
    ]);
    if (!agent) throw new NotFoundError('agent', id);
    return entries;
  },
});

export type AgentUseCases = ReturnType<typeof makeAgentUseCases>;
