import {
  DEFAULT_REMIND_BUSY_ABOVE_TOKENS,
  handoffLimits,
  handoffWritten,
  isHandoffTurn,
  overHandoffLimit,
  waitsOnOwner,
  worksInBackground,
} from '@modelboard/shared';
import type { ActiveAgent, MessageId, Timestamp } from '@modelboard/shared';

/** The window the scale shows while no agent has reported one. */
const USUAL_WINDOW = 1_000_000;

/** How long a handoff asked for on the Agents screen can be undone before it goes out. */
export const HANDOFF_UNDO_MS = 5_000;
/** A request found this long after it was made, on a page opened later, is no longer sent. */
const HANDOFF_STALE_MS = 60_000;
/** An idle agent takes a request at once; one that has not by now will not. */
const HANDOFF_UNANSWERED_MS = 2 * 60_000;

export type ContextGroupId = 'over' | 'warn' | 'under';

/** The context a reminder is due at; the usual one while reminders are off. */
export const reminderMark = (setting: number | null): number =>
  setting ?? DEFAULT_REMIND_BUSY_ABOVE_TOKENS;

const contextGroup = (agent: ActiveAgent, reminder: number): ContextGroupId =>
  overHandoffLimit(agent) ? 'over' : (agent.context?.usedTokens ?? 0) > reminder ? 'warn' : 'under';

/** The agents by what their context calls for, each group largest first; empty groups left out. */
export const contextGroups = (
  agents: readonly ActiveAgent[],
  reminder: number,
): { readonly id: ContextGroupId; readonly agents: readonly ActiveAgent[] }[] => {
  const used = (a: ActiveAgent): number => a.context?.usedTokens ?? 0;
  const sorted = [...agents].sort((a, b) => used(b) - used(a) || a.id.localeCompare(b.id));
  return (['over', 'warn', 'under'] as const)
    .map((id) => ({ id, agents: sorted.filter((a) => contextGroup(a, reminder) === id) }))
    .filter((group) => group.agents.length > 0);
};

/** The window most of the list's bars end at: the largest one. */
export const scaleWindow = (agents: readonly ActiveAgent[]): number =>
  Math.max(0, ...agents.map((a) => a.context?.maxTokens ?? 0)) || USUAL_WINDOW;

/** Where the marks fall on a bar that ends at `window`, 0 to 1; a reminder past the limit has none. */
export const contextMarks = (
  window: number,
  reminder: number,
): { readonly reminder: number | null; readonly limit: number; readonly limitTokens: number } => {
  const { limit } = handoffLimits(window);
  return {
    reminder: reminder < limit ? reminder / window : null,
    limit: limit / window,
    limitTokens: limit,
  };
};

/** The agent's state in words. `offline`: the last one known of an agent on an offline computer. */
export const activeStateText = (agent: ActiveAgent, offline: boolean): string => {
  if (waitsOnOwner(agent)) return offline ? 'Needed you' : 'Needs you';
  if (worksInBackground(agent)) {
    const jobs = `${String(agent.backgroundJobs)} job${agent.backgroundJobs === 1 ? '' : 's'}`;
    return offline ? `Had ${jobs}` : `${jobs} running`;
  }
  if (agent.status === 'running' || agent.status === 'queued') {
    return offline ? 'Was working' : 'Working';
  }
  return offline ? 'Was idle' : 'Idle';
};

/** When the agent last did something, as known; null: it is in a turn now. */
export const activeSince = (agent: ActiveAgent, offline: boolean): Timestamp | null => {
  if (agent.status === 'running' && !waitsOnOwner(agent) && !offline) return null;
  const { turnStartedAt, lastActivityAt } = agent;
  const later =
    turnStartedAt !== null && (lastActivityAt === null || turnStartedAt > lastActivityAt)
      ? turnStartedAt
      : lastActivityAt;
  return later ?? agent.createdAt;
};

/** A handoff asked for on the Agents screen, kept until the agent has taken it. */
export interface HandoffRequest {
  /** The request's message, so that sending it twice asks once. */
  readonly messageId: MessageId;
  /** What to call the agent in a notice. */
  readonly name: string;
  /** `Date.now()` when it was asked for. */
  readonly askedAt: number;
  /** `Agent.handoff.turnStartedAt` at the request: another one is the turn that answers it. */
  readonly before: Timestamp | null;
  readonly sent: boolean;
}

export type RequestDue =
  { readonly kind: 'wait'; readonly ms: number } | { readonly kind: 'send' | 'stale' };

/** What to do now with a request that has not gone out. */
export const requestDue = (request: HandoffRequest, now: number): RequestDue => {
  const age = Math.max(0, now - request.askedAt);
  if (age < HANDOFF_UNDO_MS) return { kind: 'wait', ms: HANDOFF_UNDO_MS - age };
  return { kind: age < HANDOFF_STALE_MS ? 'send' : 'stale' };
};

/** The request led to a handoff turn, or the agent has let it pass. */
export const requestSettled = (
  request: HandoffRequest,
  agent: ActiveAgent,
  now: number,
): boolean => {
  if (!request.sent) return false;
  if (agent.handoff !== null && agent.handoff.turnStartedAt !== request.before) return true;
  const idle = agent.status === 'idle' || agent.status === 'error';
  return idle && now - request.askedAt > HANDOFF_UNANSWERED_MS;
};

/** `asked` until the agent has handed off, `done` until its next turn. */
export type HandoffState = 'none' | 'asked' | 'done';

export const handoffState = (agent: ActiveAgent, requested: boolean): HandoffState => {
  if (requested) return 'asked';
  if (handoffWritten(agent)) return 'done';
  const busy = agent.status !== 'idle' && agent.status !== 'error';
  return busy && isHandoffTurn(agent) ? 'asked' : 'none';
};
