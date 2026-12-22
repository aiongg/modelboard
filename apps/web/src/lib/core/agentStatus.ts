import { isHandoffTurn, waitsOnOwner, worksInBackground } from '@modelboard/shared';
import type { Agent, AgentStatus } from '@modelboard/shared';

/** A turn is under way or waiting its turn, so stopping would interrupt something. */
export const isBusy = (status: AgentStatus): boolean =>
  status === 'running' || status === 'queued' || status === 'awaiting_permission';

/**
 * What the user needs to know about an agent at a glance, most urgent first: it waits for them,
 * its last turn failed, it works, it finished a turn they have not looked at, or nothing.
 */
export type AgentActivity = 'waiting' | 'error' | 'working' | 'unread' | 'idle';

export interface ActivityInput {
  readonly status: AgentStatus;
  /** Background jobs still running; between turns they keep the agent working. */
  readonly backgroundJobs?: number;
  /** Prompts that wait on the user, whatever the status. */
  readonly waitingPrompts?: number;
  /** When the agent's last turn for the user to see ended (`newsEndedAt`). */
  readonly lastActivityAt: string | null;
  /** The `lastActivityAt` this device last showed the user, or null for none. */
  readonly seenAt: string | null;
  /** The loaded transcript has a permission request nobody answered yet. */
  readonly pendingPermission: boolean;
}

/**
 * When the agent's last turn worth the user's attention ended. An automatic handoff turn is not
 * news: the chat shows its offer to pick up, but counts as unread only if the turn before it was.
 * A handoff the user asked for is news like any reply.
 */
export const newsEndedAt = (
  agent: Pick<Agent, 'lastActivityAt' | 'handoff' | 'turnStartedAt'>,
): string | null =>
  agent.handoff !== null && !agent.handoff.manual && isHandoffTurn(agent)
    ? agent.handoff.afterActivityAt
    : agent.lastActivityAt;

/** The agent finished a turn after the one this device last showed. */
export const hasUnseenTurn = (lastActivityAt: string | null, seenAt: string | null): boolean =>
  lastActivityAt !== null && (seenAt === null || lastActivityAt > seenAt);

export const agentActivity = (input: ActivityInput): AgentActivity => {
  if (waitsOnOwner(input) || input.pendingPermission) return 'waiting';
  if (worksInBackground(input)) return 'working';
  switch (input.status) {
    case 'running':
    case 'queued':
      return 'working';
    case 'error':
      return 'error';
    default:
      return hasUnseenTurn(input.lastActivityAt, input.seenAt) ? 'unread' : 'idle';
  }
};
