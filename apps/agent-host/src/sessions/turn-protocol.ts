import { protocolCallOf } from '@modelboard/shared';
import type {
  ProtocolToolName,
  Timestamp,
  WorkerTaskSignal,
  WorkerTurnStall,
} from '@modelboard/shared';

/** What the Stop hook tells a turn on a task that ends without a protocol tool (design §4.2). */
export const PROTOCOL_REASON =
  'End the turn with report(), ask(), close() or handoff(). report() says where things stand ' +
  'and posts results as cards; ask() puts a question or decision to the owner; close() closes ' +
  'a finished task; handoff() continues the task in a new session.';

export const QUESTION_REASON =
  'Questions to the owner go through ask(): call it with the question, and its options if it ' +
  'has any, instead of asking in prose.';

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

/** The last paragraph of `text` ends with a question mark (closing quotes and emphasis aside). */
export const endsWithQuestion = (text: string): boolean => {
  const paragraphs = text.trim().split(/\n\s*\n/);
  const last = paragraphs[paragraphs.length - 1] ?? '';
  return /\?["'”’)*_\s]*$/.test(last);
};

type Outcome = 'ok' | 'no_report' | 'prose_question';

/**
 * One task session's protocol bookkeeping for its current turn: which protocol tools it called,
 * what the Stop hook decided, and how the turn ended. The Stop hook holds a turn once; the turn's
 * summary is taken once, as `finish` returns it.
 */
export class TurnProtocol {
  #startedAt: Timestamp | null = null;
  #calls: ProtocolToolName[] = [];
  /**
   * Counted here rather than read from `stop_hook_active`, which a block by any other Stop hook
   * also sets.
   */
  #blocked = false;
  #outcome: Outcome | null = null;
  #lastText: string | null = null;
  #denied = false;
  #limit: { resetsAt: Timestamp | null } | null = null;
  /** The Stop hook let the turn end with background work running: the session goes on. */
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
    this.#blocked = false;
    this.#outcome = null;
    this.#lastText = null;
    this.#denied = false;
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

  /** The owner denied a tool permission during the turn. */
  noteDenied(): void {
    this.#denied = true;
  }

  /** The account's usage limit stopped a request. */
  noteLimit(resetsAt: Timestamp | null): void {
    this.#limit = { resetsAt: resetsAt ?? this.#limit?.resetsAt ?? null };
  }

  /** The Stop hook's decision; holds the turn at most once. */
  checkStop(check: StopCheck): StopVerdict {
    if (check.lastAssistantMessage !== null) this.noteText(check.lastAssistantMessage);
    // A turn that hands off or closes ends here, whatever still runs.
    const ends = this.#calls.includes('handoff') || this.#calls.includes('close');
    this.#paused = check.wakingWork && !ends;
    if (this.#paused) return { block: false };
    const noCall = this.#calls.length === 0;
    const question =
      !this.#calls.includes('ask') && this.#lastText !== null && endsWithQuestion(this.#lastText);
    if (!noCall && !question) {
      this.#outcome = 'ok';
      return { block: false };
    }
    if (!this.#blocked) {
      this.#blocked = true;
      const reason = noCall
        ? question
          ? `${PROTOCOL_REASON} ${QUESTION_REASON}`
          : PROTOCOL_REASON
        : QUESTION_REASON;
      return { block: true, reason };
    }
    this.#outcome = noCall ? 'no_report' : 'prose_question';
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
    const ended = this.#calls.at(-1) ?? 'none';
    return {
      kind: 'turn_ended',
      startedAt,
      ended,
      stall: this.#stall(end, ended === 'none'),
      lastText: this.#lastText,
      proseQuestion: this.#outcome === 'prose_question' && end.error === null,
      interrupted: end.interrupted,
    };
  }

  #stall(end: TurnEnd, noCall: boolean): WorkerTurnStall | null {
    if (end.interrupted) return null;
    if (end.error !== null) {
      const detail = end.error.slice(0, STALL_DETAIL_MAX);
      if (this.#limit !== null || USAGE_LIMIT_TEXT.test(end.error)) {
        return { reason: 'usage_limit', detail, resetsAt: this.#limit?.resetsAt ?? null };
      }
      return { reason: 'error', detail, resetsAt: null };
    }
    if (!noCall) return null;
    return {
      reason: this.#denied ? 'permission_denied' : 'no_report',
      detail: null,
      resetsAt: null,
    };
  }
}
