import { protocolCallOf, TASK_TOOL_NAMES } from '@modelboard/shared';
import type {
  ProtocolToolName,
  Timestamp,
  WorkerTaskSignal,
  WorkerTurnStall,
} from '@modelboard/shared';

/** How an error reads when the account's usage limit stopped the turn. */
export const USAGE_LIMIT_TEXT = /usage limit|hit your (?:usage )?limit|limit reached/i;
/** How an error reads when the conversation no longer fits the model's window. */
export const PROMPT_TOO_LONG_TEXT = /prompt is too long|exceeds? (?:the )?context limit/i;
const STALL_DETAIL_MAX = 2_000;
/** The whole of the CLI's usage-limit message, e.g. "You've hit your weekly limit · resets …". */
const LIMIT_MESSAGE = /^You['’]ve hit your [^\n]*limit[^\n]*$/i;

/**
 * `text` is the stall's own error, which the CLI also writes as the turn's last assistant text:
 * the stall already says it, so it is not kept as a note.
 */
export const isStallText = (text: string, stall: WorkerTurnStall): boolean => {
  const trimmed = text.trim();
  if (stall.detail !== null && trimmed === stall.detail.trim()) return true;
  return stall.reason === 'usage_limit' && LIMIT_MESSAGE.test(trimmed);
};

/** What the Stop hook knows when the model is about to end its turn. */
export interface StopCheck {
  /** Text of the last assistant message, as the SDK reports it. */
  lastAssistantMessage: string | null;
  /**
   * Work that wakes the session later is still under way (a subagent, monitor or workflow, or a
   * scheduled wakeup): the session goes on by itself. Long-lived shells do not count.
   */
  wakingWork: boolean;
  /**
   * Any background work runs, long-lived shells included: the session hears when it finishes.
   * Optional because the hook leaves it out where it cannot tell.
   */
  backgroundWork?: boolean;
  /** This Stop follows a Stop hook block within the same turn. */
  stopHookActive?: boolean;
}

export type StopVerdict = { block: false } | { block: true; reason: string };

/**
 * The key of the session's task when it is a sub-task still open with nothing pending (no open
 * ask, not in review), so finished work would sit unclosed; null otherwise.
 */
export type OpenSubtaskCheck = () => Promise<string | null>;

/**
 * Whether the session got its close reminder before, under an earlier worker: workers restart
 * across deploys while the session stays the same.
 */
export type RemindedCheck = () => Promise<boolean>;

/**
 * The reminder a sub-task session gets, once, the first time it ends a turn with its task still
 * open. Later reminders mostly bought a turn repeating what the session waits on.
 */
export const closeReminder = (key: string): string =>
  `Your task ${key} is still open. If its work is done, close it with ${TASK_TOOL_NAMES.close} ` +
  '(summary with the evidence). If you are waiting on something, say on what in one line.';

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
  /** The session got its reminder to close the task; null until `remindedBefore` answers. */
  #reminded: boolean | null = null;
  readonly #openSubtask: OpenSubtaskCheck | null;
  readonly #remindedBefore: RemindedCheck;

  /** `openSubtask`: null for sessions that are never reminded to close their task. */
  constructor(
    openSubtask: OpenSubtaskCheck | null = null,
    remindedBefore: RemindedCheck = () => Promise.resolve(false),
  ) {
    this.#openSubtask = openSubtask;
    this.#remindedBefore = remindedBefore;
  }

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

  /**
   * The Stop hook: notes whether the session goes on with background work. The first sub-task
   * turn of the session that ends with the task open and nothing under way is held with
   * `closeReminder`; a turn that closed, handed off or asked, or any turn after the reminder,
   * ends.
   */
  async checkStop(check: StopCheck): Promise<StopVerdict> {
    if (check.lastAssistantMessage !== null) this.noteText(check.lastAssistantMessage);
    // A turn that hands off or closes ends here, whatever still runs.
    const ends = this.#calls.includes('handoff') || this.#calls.includes('close');
    this.#paused = check.wakingWork && !ends;
    if (
      this.#openSubtask === null ||
      this.#reminded === true ||
      check.stopHookActive === true ||
      ends ||
      this.#calls.includes('ask') ||
      check.wakingWork ||
      check.backgroundWork === true
    ) {
      return { block: false };
    }
    this.#reminded ??= await this.#remindedBefore();
    if (this.#reminded) return { block: false };
    const key = await this.#openSubtask();
    if (key === null) return { block: false };
    this.#reminded = true;
    return { block: true, reason: closeReminder(key) };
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
