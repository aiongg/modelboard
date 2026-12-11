import type { Agent, AgentId } from '@modelboard/shared';
import { PEER_QUEUE_MAX, PEER_RATE } from '@modelboard/shared';
import { ApiHttpError } from '../http/errors.ts';

interface Sent {
  at: number;
  messageId: string;
}

/**
 * Limits the messages agents send to agents on this instance, so two agents answering each
 * other cannot go on forever: `PEER_RATE` per sending agent, and `PEER_QUEUE_MAX` waiting for
 * one receiving agent (received after its last turn ended). A repeat of a message id that was
 * taken passes without counting again: retries are safe. Kept in memory.
 */
export class PeerRateLimit {
  #bySender = new Map<string, Sent[]>();
  #byTarget = new Map<AgentId, Sent[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Throws `rate_limited` when the message may not go now. `sender` names the sending agent
   * across machines, e.g. `<machineId>/<agentId>`.
   */
  check(sender: string, senderTitle: string, target: Agent, messageId: string): void {
    const now = this.now();
    const sent = this.#recent(this.#bySender, sender, now - PEER_RATE.perMs);
    if (sent.some((s) => s.messageId === messageId)) return;
    if (sent.length >= PEER_RATE.messages) {
      throw new ApiHttpError(
        'rate_limited',
        `${senderTitle} sent ${String(PEER_RATE.messages)} messages in the last minute, the most ` +
          'one agent may send here; wait a minute before sending again',
      );
    }
    const waiting = this.#waiting(target);
    if (waiting.length >= PEER_QUEUE_MAX) {
      throw new ApiHttpError(
        'rate_limited',
        `"${target.title}" has ${String(PEER_QUEUE_MAX)} messages from other agents waiting; ` +
          'wait until it has worked through them',
      );
    }
  }

  /** Counts a message that was delivered. */
  record(sender: string, target: Agent, messageId: string): void {
    const now = this.now();
    const sent = this.#recent(this.#bySender, sender, now - PEER_RATE.perMs);
    if (sent.some((s) => s.messageId === messageId)) return;
    sent.push({ at: now, messageId });
    this.#bySender.set(sender, sent);
    this.#byTarget.set(target.id, [...this.#waiting(target), { at: now, messageId }]);
  }

  /** The sender's messages since `after`; drops the sender once it has none. */
  #recent(map: Map<string, Sent[]>, key: string, after: number): Sent[] {
    const kept = (map.get(key) ?? []).filter((s) => s.at > after);
    if (kept.length === 0) map.delete(key);
    else map.set(key, kept);
    return kept;
  }

  #waiting(target: Agent): Sent[] {
    const endedAt = target.lastActivityAt === null ? 0 : Date.parse(target.lastActivityAt);
    return this.#recent(this.#byTarget, target.id, endedAt);
  }
}
