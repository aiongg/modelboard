import type { Agent, AgentId } from '@modelboard/shared';
import {
  PEER_MACHINE_RATE,
  PEER_MACHINE_SENDERS,
  PEER_QUEUE_MAX,
  PEER_RATE,
  PEER_READ_RATE,
} from '@modelboard/shared';

/** A peer tool call the limits or the lookups refuse, with the code the tool reports. */
export class PeerRefusal extends Error {
  constructor(
    readonly code: 'not_found' | 'rate_limited' | 'unavailable' | 'validation_failed',
    message: string,
  ) {
    super(message);
  }
}

interface Sent {
  at: number;
  messageId: string;
}

/**
 * Who sends a message: `machineId` is the sender's computer when the target is on another one
 * (`hub` for the hub), null when both are on the same computer.
 */
export interface PeerSenderKey {
  machineId: string | null;
  agentId: string;
  title: string;
}

/** A message's place in the limits, taken before it is delivered. */
export interface Reservation {
  /** The message was delivered: it waits for the target's next turn from now. */
  commit(): void;
  /** The message was not delivered: it no longer counts. */
  release(): void;
}

const NOTHING: Reservation = { commit: () => undefined, release: () => undefined };

/**
 * A delivered message nobody's turn took after this long is no longer counted as waiting. Agents
 * take their messages in their next turn, so only a broken agent gets here.
 */
const WAITING_MAX_MS = 60 * 60_000;
const SWEEP_MS = 60_000;

const parseTime = (at: string | null): number => (at === null ? 0 : Date.parse(at));

/**
 * Limits what agents may do with other agents, so that agents answering each other cannot go
 * on forever and the agents of one computer cannot flood another:
 * - per sending agent `PEER_RATE`, per sending machine `PEER_MACHINE_RATE` and
 *   `PEER_MACHINE_SENDERS`;
 * - `PEER_QUEUE_MAX` waiting for one receiving agent: delivered, and no turn of it has started
 *   since;
 * - per reading machine `PEER_READ_RATE`.
 * A message takes its place synchronously as it is checked, so parallel sends cannot pass
 * together. A repeat of a message id that holds a place passes without counting again: retries
 * are safe. Kept in memory; expired entries are swept on a timer that keeps no process alive.
 */
export class PeerRateLimit {
  #bySender = new Map<string, Sent[]>();
  #byMachine = new Map<string, Sent[]>();
  /** Per machine: its sending agents, by when each last sent. */
  #machineSenders = new Map<string, Map<string, number>>();
  #byTarget = new Map<AgentId, Sent[]>();
  #reads = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {
    setInterval(() => {
      this.sweep();
    }, SWEEP_MS).unref();
  }

  /** Takes the message's place, or throws `rate_limited` when it may not go now. */
  reserve(sender: PeerSenderKey, target: Agent, messageId: string): Reservation {
    const now = this.now();
    const senderKey = `${sender.machineId ?? ''}/${sender.agentId}`;
    const sent = this.#recent(this.#bySender, senderKey, now - PEER_RATE.perMs);
    if (sent.some((s) => s.messageId === messageId)) return NOTHING;
    if (sent.length >= PEER_RATE.messages) {
      throw new PeerRefusal(
        'rate_limited',
        `${sender.title} sent ${String(PEER_RATE.messages)} messages in the last minute, the most ` +
          'one agent may send; wait a minute before sending again',
      );
    }
    const machine = sender.machineId;
    let senders: Map<string, number> | undefined;
    if (machine !== null) {
      const fromMachine = this.#recent(this.#byMachine, machine, now - PEER_MACHINE_RATE.perMs);
      if (fromMachine.length >= PEER_MACHINE_RATE.messages) {
        throw new PeerRefusal(
          'rate_limited',
          `Agents on that computer sent ${String(PEER_MACHINE_RATE.messages)} messages to other ` +
            'computers in the last minute, the most one computer may send; wait a minute before ' +
            'sending again',
        );
      }
      senders = this.#senders(machine, now);
      if (!senders.has(sender.agentId) && senders.size >= PEER_MACHINE_SENDERS.senders) {
        throw new PeerRefusal(
          'rate_limited',
          `${String(PEER_MACHINE_SENDERS.senders)} agents on that computer sent messages to other ` +
            'computers recently, the most one computer may send from; wait before sending from ' +
            'another agent',
        );
      }
    }
    const waiting = this.#waiting(target);
    if (waiting.length >= PEER_QUEUE_MAX) {
      throw new PeerRefusal(
        'rate_limited',
        `"${target.title}" has ${String(PEER_QUEUE_MAX)} messages from other agents waiting; ` +
          'wait until it has worked through them',
      );
    }

    const entry: Sent = { at: now, messageId };
    const waits: Sent = { at: now, messageId };
    const previousSeen = senders?.get(sender.agentId);
    this.#bySender.set(senderKey, [...sent, entry]);
    if (machine !== null && senders) {
      this.#byMachine.set(machine, [...(this.#byMachine.get(machine) ?? []), entry]);
      senders.set(sender.agentId, now);
      this.#machineSenders.set(machine, senders);
    }
    this.#byTarget.set(target.id, [...waiting, waits]);
    return {
      commit: () => {
        waits.at = this.now();
      },
      release: () => {
        const drop = (map: Map<string, Sent[]>, key: string): void => {
          const kept = (map.get(key) ?? []).filter((s) => s !== entry && s !== waits);
          if (kept.length === 0) map.delete(key);
          else map.set(key, kept);
        };
        drop(this.#bySender, senderKey);
        drop(this.#byTarget, target.id);
        if (machine !== null) {
          drop(this.#byMachine, machine);
          if (previousSeen === undefined) senders?.delete(sender.agentId);
          else senders?.set(sender.agentId, previousSeen);
        }
      },
    };
  }

  /** Counts one look at another computer's agents from `machine`; throws `rate_limited` past the limit. */
  read(machine: string): void {
    const now = this.now();
    const reads = (this.#reads.get(machine) ?? []).filter((at) => at > now - PEER_READ_RATE.perMs);
    if (reads.length >= PEER_READ_RATE.requests) {
      this.#reads.set(machine, reads);
      throw new PeerRefusal(
        'rate_limited',
        `Agents on that computer looked at agents on other computers ` +
          `${String(PEER_READ_RATE.requests)} times in the last minute, the most one computer ` +
          'may; wait a minute before looking again',
      );
    }
    this.#reads.set(machine, [...reads, now]);
  }

  /** Drops what no limit counts any more. */
  sweep(): void {
    const now = this.now();
    for (const key of [...this.#bySender.keys()]) {
      this.#recent(this.#bySender, key, now - PEER_RATE.perMs);
    }
    for (const key of [...this.#byMachine.keys()]) {
      this.#recent(this.#byMachine, key, now - PEER_MACHINE_RATE.perMs);
    }
    for (const key of [...this.#machineSenders.keys()]) this.#senders(key, now);
    for (const key of [...this.#byTarget.keys()]) {
      this.#recent(this.#byTarget, key, now - WAITING_MAX_MS);
    }
    for (const [key, reads] of [...this.#reads]) {
      const kept = reads.filter((at) => at > now - PEER_READ_RATE.perMs);
      if (kept.length === 0) this.#reads.delete(key);
      else this.#reads.set(key, kept);
    }
  }

  /** Keys the limiter holds, for tests of the sweep. */
  get size(): number {
    return (
      this.#bySender.size +
      this.#byMachine.size +
      this.#machineSenders.size +
      this.#byTarget.size +
      this.#reads.size
    );
  }

  /** The entries since `after`; drops the key once it has none. */
  #recent(map: Map<string, Sent[]>, key: string, after: number): Sent[] {
    const kept = (map.get(key) ?? []).filter((s) => s.at > after);
    if (kept.length === 0) map.delete(key);
    else map.set(key, kept);
    return kept;
  }

  /** The machine's senders within the window; the map stays registered only while it has some. */
  #senders(machine: string, now: number): Map<string, number> {
    const senders = this.#machineSenders.get(machine) ?? new Map<string, number>();
    for (const [agent, at] of senders) {
      if (at <= now - PEER_MACHINE_SENDERS.perMs) senders.delete(agent);
    }
    if (senders.size === 0) this.#machineSenders.delete(machine);
    else this.#machineSenders.set(machine, senders);
    return senders;
  }

  /** Messages delivered to the target that no turn of it has taken yet. */
  #waiting(target: Agent): Sent[] {
    const started = parseTime(target.turnStartedAt);
    const now = this.now();
    return this.#recent(this.#byTarget, target.id, now - WAITING_MAX_MS).filter(
      (s) => s.at >= started,
    );
  }
}
