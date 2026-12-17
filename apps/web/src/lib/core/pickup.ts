import { handoffWritten, isHandoffTurn } from '@modelboard/shared';
import type { Agent, AgentEntry, Settings } from '@modelboard/shared';
import { isBusy } from './agentStatus.ts';
import type { OutgoingMessage } from './transcript.ts';
import { formatTokens } from './usage.ts';

export type ColdLimits = Pick<Settings, 'coldAfterMinutes' | 'coldContextTokens'>;

/**
 * Why a chat offers to pick up in a new chat. `cold`: its prompt cache has expired and its
 * context is large, so the next message writes all of it to the cache again. `handoff`: its
 * last turn wrote a handoff, which a new chat starts from.
 */
export interface PickupOffer {
  readonly reason: 'cold' | 'handoff';
  readonly idleMs: number;
  readonly usedTokens: number;
}

const MINUTE = 60_000;

/**
 * The offer for a chat with no turn running whose last turn ended at least `coldAfterMinutes`
 * ago and whose context holds at least `coldContextTokens`; null otherwise.
 */
export const coldOffer = (
  agent: Pick<Agent, 'status' | 'lastActivityAt' | 'context'>,
  limits: ColdLimits,
  now: number,
): PickupOffer | null => {
  if (agent.status !== 'idle' && agent.status !== 'error') return null;
  if (agent.lastActivityAt === null || agent.context === null) return null;
  const idleMs = now - Date.parse(agent.lastActivityAt);
  const usedTokens = agent.context.usedTokens;
  if (idleMs < limits.coldAfterMinutes * MINUTE || usedTokens < limits.coldContextTokens) {
    return null;
  }
  return { reason: 'cold', idleMs, usedTokens };
};

/** The offer for a chat with no turn running whose last turn wrote a handoff. */
export const handoffOffer = (
  agent: Pick<Agent, 'status' | 'lastActivityAt' | 'context' | 'handoff' | 'turnStartedAt'>,
  now: number,
): PickupOffer | null => {
  if (agent.status !== 'idle' && agent.status !== 'error') return null;
  if (!handoffWritten(agent) || agent.lastActivityAt === null) return null;
  return {
    reason: 'handoff',
    idleMs: now - Date.parse(agent.lastActivityAt),
    usedTokens: agent.context?.usedTokens ?? 0,
  };
};

/** The chat's running or waiting turn answers a handoff request the user asked for. */
export const handingOff = (agent: Pick<Agent, 'status' | 'handoff' | 'turnStartedAt'>): boolean =>
  isBusy(agent.status) && agent.handoff?.manual === true && isHandoffTurn(agent);

/**
 * Why the user cannot ask the chat for a handoff now, or null when they can. It needs a
 * conversation to hand off, no turn running or waiting, and nothing the user sent still on its
 * way; a failed message does not block it.
 */
export const handoffBlocked = (
  agent: Pick<Agent, 'status' | 'claudeSessionId' | 'handoff' | 'turnStartedAt'>,
  outbox: readonly OutgoingMessage[],
): string | null => {
  if (agent.claudeSessionId === null) return 'Available once the chat has a reply.';
  const onItsWay = outbox.filter((m) => m.state !== 'failed');
  if (onItsWay.some((m) => m.handoff === true) || handingOff(agent)) return 'Handoff requested.';
  if (isBusy(agent.status) || onItsWay.length > 0) return 'Available once the turn ends.';
  return null;
};

/**
 * Why the user cannot pick the chat up in a new chat now, or null when they can: as for a
 * handoff, and not while the chat itself still waits to start from a pickup.
 */
export const pickupBlocked = (
  agent: Pick<Agent, 'status' | 'claudeSessionId' | 'handoff' | 'turnStartedAt' | 'pendingPickup'>,
  outbox: readonly OutgoingMessage[],
): string | null =>
  agent.pendingPickup !== null
    ? 'Available once this chat has picked up.'
    : handoffBlocked(agent, outbox);

/**
 * The user has sent this chat a message since its last turn ended (it may still be on its way
 * or have failed), so they already chose to go on here: the chat does not ask again.
 */
export const sentSinceLastTurn = (
  lastActivityAt: string | null,
  entries: readonly AgentEntry[],
  outbox: readonly OutgoingMessage[],
): boolean =>
  outbox.length > 0 ||
  (lastActivityAt !== null &&
    entries.some(
      (e) =>
        e.kind === 'user_message' &&
        e.source === 'user' &&
        !e.handoff &&
        e.createdAt > lastActivityAt,
    ));

/** "40 min", "2 h 5 min", "3 d". */
export const formatIdle = (ms: number): string => {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${String(Math.floor(hours / 24))} d`;
  const rest = minutes % 60;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
};

/** One line on why the offer is made, for the row under the transcript and the send prompt. */
export const describeOffer = (offer: PickupOffer): string =>
  offer.reason === 'handoff'
    ? `Handoff written for a new chat, which starts from it instead of ` +
      `${formatTokens(offer.usedTokens)} tokens of context.`
    : `Idle ${formatIdle(offer.idleMs)} with ${formatTokens(offer.usedTokens)} tokens of ` +
      'context: the next message rereads all of it.';

/** `/clear` starts the chat over, so it never needs the cold-send prompt. */
export const isClearCommand = (text: string): boolean => /^\/clear(\s|$)/.test(text.trim());
