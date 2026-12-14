import { protocolCallOf } from '@modelboard/shared';
import type {
  ProtocolToolName,
  Timestamp,
  WorkerTaskSignal,
  WorkerTurnStall,
} from '@modelboard/shared';

const USAGE_LIMIT_TEXT = /usage limit|hit your (?:usage )?limit|limit reached/i;
const STALL_DETAIL_MAX = 2_000;

/** What the Stop hook knows when the model is about to end its turn. */
export interface StopCheck {
  /** Text of the last assistant message, as the SDK reports it. */
  lastAssistantMessage: string | null;
  /**
   * Work that wakes the session later is still under way (a subagent, monitor or workflow, or a
   * scheduled wakeup): the session goes on by itself. Long-lived shells do not count.
   */
  wakingWork: boolean;
}

export type StopVerdict = { block: false } | { block: true; reason: string };

/** How a turn came to its end, as the session saw it. */
export interface TurnEnd {
  /** The turn's error: the session failed, or its result is an error. Null when it succeeded. */
  error: string | null;
  /** The user stopped the turn. */
  interrupted: boolean;
}

/**
 * One task session's bookkeeping for its current turn: which protocol tools it called, whether
 * it ended with background work still running, and how it ended. The Stop hook only watches; any
 * turn may end. The turn's summary is taken once, as `finish` returns it.
 */
export class TurnProtocol {
  #startedAt: Timestamp | null = null;
  #calls: ProtocolToolName[] = [];
  #lastText: string | null = null;
  #limit: { resetsAt: Timestamp | null } | null = null;
  /** The turn ended with background work running: the session goes on. */
  #paused = false;

  /**
   * A turn starts. `prompted`: something was sent to the session; otherwise the session resumed
   * by itself, and a turn it paused for background work goes on from before.
   */
  start(at: Timestamp, prompted: boolean): void {
    if (!prompted && this.#paused && this.#startedAt !== null) {
      this.#paused = false;
      return;
    }
    this.#startedAt = at;
    this.#calls = [];
    this.#lastText = null;
    this.#limit = null;
    this.#paused = false;
  }

  get running(): boolean {
    return this.#startedAt !== null;
  }

  /** A main-conversation tool call finished; a failed protocol call does not count. */
  noteToolCall(transcriptName: string, failed: boolean): void {
    const name = protocolCallOf(transcriptName);
    if (name !== null && !failed) this.#calls.push(name);
  }

  get calledHandoff(): boolean {
    return this.#calls.includes('handoff');
  }

  noteText(text: string): void {
    if (text.trim() !== '') this.#lastText = text;
  }

  /** The account's usage limit stopped a request. */
  noteLimit(resetsAt: Timestamp | null): void {
    this.#limit = { resetsAt: resetsAt ?? this.#limit?.resetsAt ?? null };
  }

  /** The Stop hook: notes whether the session goes on with background work; never holds a turn. */
  checkStop(check: StopCheck): StopVerdict {
    if (check.lastAssistantMessage !== null) this.noteText(check.lastAssistantMessage);
    // A turn that hands off or closes ends here, whatever still runs.
    const ends = this.#calls.includes('handoff') || this.#calls.includes('close');
    this.#paused = check.wakingWork && !ends;
    return { block: false };
  }

  /**
   * The turn ended: its summary for the host, or null when there is none to give (no turn
   * started, already given, or the session goes on with background work).
   */
  finish(end: TurnEnd): Extract<WorkerTaskSignal, { kind: 'turn_ended' }> | null {
    const startedAt = this.#startedAt;
    if (startedAt === null || (this.#paused && end.error === null && !end.interrupted)) {
      return null;
    }
    this.#startedAt = null;
    this.#paused = false;
    return {
      kind: 'turn_ended',
      startedAt,
      ended: this.#calls.at(-1) ?? 'none',
      stall: this.#stall(end),
      lastText: this.#lastText,
      proseQuestion: false,
      interrupted: end.interrupted,
    };
  }

  /** A turn stalls only when it failed; ending without a protocol call is how turns end. */
  #stall(end: TurnEnd): WorkerTurnStall | null {
    if (end.interrupted || end.error === null) return null;
    const detail = end.error.slice(0, STALL_DETAIL_MAX);
    if (this.#limit !== null || USAGE_LIMIT_TEXT.test(end.error)) {
      return { reason: 'usage_limit', detail, resetsAt: this.#limit?.resetsAt ?? null };
    }
    return { reason: 'error', detail, resetsAt: null };
  }
}
