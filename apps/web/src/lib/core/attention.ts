import type { AgentStatus, WorkspaceId } from '@modelboard/shared';
import type { AgentActivity } from './agentStatus.ts';

/** A chat of any workspace with its activity as this device judges it. */
export interface ChatAttention {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly title: string;
  readonly activity: AgentActivity;
  readonly status: AgentStatus;
  readonly turnStartedAt: string | null;
  /** When it last did something (`chatActivityAt`). */
  readonly activityAt: string;
  /** It has no window on its board. */
  readonly closed: boolean;
}

const URGENCY: Record<AgentActivity, number> = {
  waiting: 4,
  error: 3,
  unread: 2,
  working: 1,
  idle: 0,
};

/** The more urgent of two activities (waiting, failed, unread, working, idle). */
export const moreUrgent = (a: AgentActivity, b: AgentActivity): AgentActivity =>
  URGENCY[b] > URGENCY[a] ? b : a;

/**
 * What the chat asks of the user outside its window. Closing a window ends the chat's turn, so
 * a closed chat's failure or finished turn is old news; only a request still waiting counts.
 */
export const attentionOf = (chat: ChatAttention): AgentActivity =>
  chat.closed && chat.activity !== 'waiting' ? 'idle' : chat.activity;

/** The chats waiting on the user, failed, or with a turn not seen here: most urgent, then newest first. */
export const needsYou = (chats: Iterable<ChatAttention>): ChatAttention[] =>
  [...chats]
    .filter((c) => URGENCY[attentionOf(c)] >= URGENCY.unread)
    .sort(
      (a, b) =>
        URGENCY[attentionOf(b)] - URGENCY[attentionOf(a)] ||
        b.activityAt.localeCompare(a.activityAt),
    );

/** Per workspace, the most urgent activity among its chats; absent when they are all idle. */
export const workspaceActivity = (
  chats: Iterable<ChatAttention>,
): ReadonlyMap<WorkspaceId, AgentActivity> => {
  const result = new Map<WorkspaceId, AgentActivity>();
  for (const chat of chats) {
    const activity = attentionOf(chat);
    if (activity === 'idle') continue;
    const current = result.get(chat.workspaceId);
    if (current === undefined || URGENCY[activity] > URGENCY[current]) {
      result.set(chat.workspaceId, activity);
    }
  }
  return result;
};

/**
 * The chats with a window, of every workspace, that `needsYou` leaves out: newest activity
 * first.
 */
export const recentChats = (chats: Iterable<ChatAttention>): ChatAttention[] =>
  [...chats]
    .filter((c) => !c.closed && URGENCY[attentionOf(c)] < URGENCY.unread)
    .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
