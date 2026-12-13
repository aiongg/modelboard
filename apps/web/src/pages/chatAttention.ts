import { chatActivityAt, type Agent } from '@modelboard/shared';
import { agentActivity, newsEndedAt, type AgentActivity } from '../lib/core/agentStatus.ts';
import type { ChatAttention } from '../lib/core/attention.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { ChatActivityStore } from '../lib/state/chatActivityStore.svelte.ts';

type AttentionSource = Pick<
  Agent,
  | 'id'
  | 'projectId'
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
  projectId: chat.projectId,
  title: chat.title,
  activity,
  status: chat.status,
  turnStartedAt: chat.turnStartedAt,
  activityAt: chatActivityAt(chat),
  closed,
});

/**
 * Every project's chats as this device judges them: the shown project's from its live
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
    ? [...agents.agents.values()]
        .filter((agent) => agent.projectId === live.projectId)
        .map((agent) => attention(agent, false, agents.activity(agent)))
    : [];
  const others = chatActivity.chats
    .filter((c) => c.projectId !== live?.projectId)
    .map((c) =>
      attention(
        c,
        false,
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
