import type { Agent, AgentEntry, Settings } from '@modelboard/shared';
import type { OutgoingMessage } from './transcript.ts';
import { formatTokens } from './usage.ts';

export type ColdLimits = Pick<Settings, 'coldAfterMinutes' | 'coldContextTokens'>;

/**
 * Why a chat offers to pick up in a new chat. `cold`: its prompt cache has expired and its
 * context is large, so the next message writes all of it to the cache again.
 */
export interface PickupOffer {
  readonly reason: 'cold';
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
      (e) => e.kind === 'user_message' && e.source === 'user' && e.createdAt > lastActivityAt,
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
  `Idle ${formatIdle(offer.idleMs)} with ${formatTokens(offer.usedTokens)} tokens of context: ` +
  'the next message rereads all of it.';

/** `/clear` starts the chat over, so it never needs the cold-send prompt. */
export const isClearCommand = (text: string): boolean => /^\/clear(\s|$)/.test(text.trim());
