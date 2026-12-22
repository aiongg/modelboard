import {
  HANDOFF_REMINDER_MIN_TOKENS,
  HANDOFF_REMINDER_STEP,
  protocolCallOf,
} from '@modelboard/shared';

/** What a session gets once its context is large; the owner sees none of it. */
export const handoffReminder = (usedTokens: number, onTask: boolean): string => {
  const size = `${String(Math.round(usedTokens / 1000))}k tokens`;
  const lead = `Automatic reminder from Modelboard, not from the user: your context is about ${size}.`;
  return onTask
    ? `${lead} Reach a stopping point, commit, let background work end, then call the handoff ` +
        'tool and end your turn. If only your report or closing the task is left, do that instead.'
    : `${lead} Carry on with what the user asked. At the next stopping point, tell the user that ` +
        'the context is large and that they can continue in a new chat. Do not create a task or ' +
        'stop work because of this reminder.';
};

/** Whether a tool call ends the session's work, after which there is nothing to remind of. */
const endsWork = (toolName: string): boolean => {
  const call = protocolCallOf(toolName);
  return call === 'handoff' || call === 'close';
};

/**
 * Decides when one open session is reminded that its context is large: as it passes the
 * threshold, then at each further `HANDOFF_REMINDER_STEP`. A context back below the threshold
 * (a compaction, `/clear`) starts over.
 */
export class HandoffReminder {
  readonly #threshold: () => Promise<number | null>;
  readonly #onTask: boolean;
  /** The context as of the latest model request; 0 before the first. */
  #usedTokens = 0;
  /** The mark (threshold plus whole steps) of the last reminder. */
  #remindedAt: number | null = null;
  #ended = false;

  /** `threshold` is asked anew each time, so a changed setting applies; null: no reminders. */
  constructor(threshold: () => Promise<number | null>, onTask: boolean) {
    this.#threshold = threshold;
    this.#onTask = onTask;
  }

  noteContext(usedTokens: number): void {
    this.#usedTokens = usedTokens;
  }

  /** A main-conversation tool call finished; a failed one ends nothing. */
  noteToolCall(toolName: string, failed: boolean): void {
    if (!failed && endsWork(toolName)) this.#ended = true;
  }

  /** The reminder due after a round of tool calls, or null. */
  async afterTools(toolNames: readonly string[]): Promise<string | null> {
    // The result of a handoff or close in this round may not have been noted yet.
    if (this.#ended || toolNames.some(endsWork)) return null;
    const used = this.#usedTokens;
    if (used < HANDOFF_REMINDER_MIN_TOKENS) {
      this.#remindedAt = null;
      return null;
    }
    const last = this.#remindedAt;
    if (last !== null && used >= last && used < last + HANDOFF_REMINDER_STEP) return null;
    const threshold = await this.#threshold();
    if (threshold === null) return null;
    if (used < threshold) {
      this.#remindedAt = null;
      return null;
    }
    const mark = used - ((used - threshold) % HANDOFF_REMINDER_STEP);
    if (last !== null && mark < last + HANDOFF_REMINDER_STEP) return null;
    this.#remindedAt = mark;
    return handoffReminder(used, this.#onTask);
  }
}
