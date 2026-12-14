import type { TaskCatchup, Timestamp } from '@modelboard/shared';

/** The task view's "Catch-up": nothing, only the refresh button, or the text. */
export type CatchupShape = 'hidden' | 'header' | 'text';

/** No text and no chat: nothing to catch up on, so no section. No text yet but a chat: the owner can ask. */
export const catchupShape = (catchup: TaskCatchup | null, chatCount: number): CatchupShape =>
  catchup !== null && catchup.text.trim() !== '' ? 'text' : chatCount > 0 ? 'header' : 'hidden';

/** `MD-58`, `MD-40.3`: a project key and a task path. */
export const TASK_KEY = /\b[A-Z]{2,4}-[1-9]\d*(?:\.[1-9]\d*)*\b/g;

/** How long the owner is away from a task before coming back to it refreshes its catch-up. */
export const CATCHUP_AWAY_MS = 30 * 60_000;

/** Latest of the timestamps given, as ISO strings compare; null when there are none. */
export const latestTime = (times: readonly (Timestamp | null | undefined)[]): Timestamp | null =>
  times.reduce<Timestamp | null>((latest, t) => (t && (!latest || t > latest) ? t : latest), null);

/**
 * Whether the owner coming back to a task should refresh its catch-up: they last had it on
 * screen more than `CATCHUP_AWAY_MS` ago (or never), and something happened after the text was
 * written. The text never changes from this while the owner keeps the task on screen.
 */
export const catchupDueOnReturn = (input: {
  /** When the owner last had the task on screen, before this visit. */
  readonly seenAt: Timestamp | null;
  /** The latest activity on the task: a turn ending, a sub-task's turn or close. */
  readonly activityAt: Timestamp | null;
  readonly catchup: TaskCatchup | null;
  readonly now: number;
}): boolean => {
  const away = input.seenAt === null || input.now - Date.parse(input.seenAt) > CATCHUP_AWAY_MS;
  if (!away || input.activityAt === null) return false;
  const writtenAt = input.catchup?.text.trim() ? input.catchup.updatedAt : null;
  return writtenAt === null || input.activityAt > writtenAt;
};
