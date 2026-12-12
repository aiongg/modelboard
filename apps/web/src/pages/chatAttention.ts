import { chatActivityAt, type Agent } from '@modelboard/shared';
import { agentActivity, newsEndedAt, type AgentActivity } from '../lib/core/agentStatus.ts';
import type { ChatAttention } from '../lib/core/attention.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { ChatActivityStore } from '../lib/state/chatActivityStore.svelte.ts';

type AttentionSource = Pick<
  Agent,
  | 'id'
  | 'workspaceId'
  | 'title'
  | 'status'
  | 'turnStartedAt'
  | 'lastActivityAt'
  | 'handoff'
  | 'createdAt'
>;

const attention = (
  chat: AttentionSource,
  closed: boolean,
  activity: AgentActivity,
): ChatAttention => ({
  id: chat.id,
  workspaceId: chat.workspaceId,
  title: chat.title,
  activity,
  status: chat.status,
  turnStartedAt: chat.turnStartedAt,
  activityAt: chatActivityAt(chat),
  closed,
});

/**
 * Every workspace's chats as this device judges them: the shown workspace's from its live
 * stores once its stream is open and its board loaded, so a read reply or an answered request
 * counts at once; the others from the server's feed, by status alone, since their cached
 * transcripts no longer update.
 */
export const chatAttention = (
  board: BoardStore | null,
  chatActivity: ChatActivityStore,
  agents: AgentsStore,
): ChatAttention[] => {
  const live = board?.live ? board : null;
  const shown = live
    ? live.chats.map(({ agent, closed }) => attention(agent, closed, agents.activity(agent)))
    : [];
  const others = chatActivity.chats
    .filter((c) => c.workspaceId !== live?.workspaceId)
    .map((c) =>
      attention(
        c,
        c.closed,
        agentActivity({
          status: c.status,
          lastActivityAt: newsEndedAt(c),
          seenAt: agents.seenAt(c.id),
          pendingPermission: false,
        }),
      ),
    );
  return [...shown, ...others];
};
