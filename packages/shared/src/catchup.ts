import { z } from 'zod';
import { Actor } from './task.ts';
import { TaskId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

/** Longest catch-up text, in characters; the model and agents are asked for far less. */
export const CATCHUP_TEXT_MAX = 20_000;
export const CatchupText = z.string().max(CATCHUP_TEXT_MAX);

/** The model that rewrites a catch-up. Sonnet only: a cheaper reader lost facts (MD-70). */
export const CATCHUP_MODEL = 'claude-sonnet-5-5';

/**
 * A task's catch-up: the curated text at the top of its right panel, what the owner should know
 * when they come back after time away. A refresh has the model rewrite it from what happened since
 * the last refresh; agents on earlier releases also write it with `catchup_update`. `text` is ''
 * until something writes it.
 */
export const TaskCatchup = z.object({
  taskId: TaskId,
  /** Markdown. */
  text: CatchupText,
  /** When `text` was last written; null while it is ''. */
  updatedAt: Timestamp.nullable(),
  /** Who wrote it last: an agent with the tool, or `system` for a refresh. */
  updatedBy: Actor.nullable(),
  /**
   * Set while a refresh runs. A refresh that started long ago (`CATCHUP_REFRESH_STALE_MS`) has
   * died with its host and counts as not running.
   */
  refreshStartedAt: Timestamp.nullable(),
  /** Why the last refresh failed; null when it succeeded or none ran. */
  refreshError: z.string().max(2_000).nullable(),
});
export type TaskCatchup = z.infer<typeof TaskCatchup>;

export const CATCHUP_REFRESH_STALE_MS = 10 * 60_000;

/** Whether a refresh of the catch-up is running now. */
export const catchupRefreshing = (catchup: TaskCatchup | null, now: number): boolean =>
  catchup?.refreshStartedAt != null &&
  now - Date.parse(catchup.refreshStartedAt) < CATCHUP_REFRESH_STALE_MS;

/**
 * POST /api/tasks/:id/catchup/refresh (the owner). Starts a refresh and answers at once; the
 * result arrives as a `task.catchup` event. `started`: a run began; `running`: one was already
 * running (this request joins it); `nothing_new`: nothing happened since the last refresh, so
 * no run. Safe to retry.
 */
export const CatchupRefreshResponse = z.object({
  status: z.enum(['started', 'running', 'nothing_new']),
  catchup: TaskCatchup.nullable(),
});
export type CatchupRefreshResponse = z.infer<typeof CatchupRefreshResponse>;

/** Longest catch-up head, in characters. */
export const CATCHUP_HEAD_MAX = 300;

/**
 * A task's one-line status: the first non-empty line of its catch-up, without Markdown heading,
 * list or emphasis markers. '' when the text has none.
 */
export const catchupHead = (text: string): string => {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  return line
    .trim()
    .replace(/^(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/^(\*\*|__)(.*?)\1:?/, '$2')
    .trim()
    .slice(0, CATCHUP_HEAD_MAX);
};

/** The head of a task's catch-up, where a listing shows a task's status line. */
export const TaskCatchupHead = z.object({ taskId: TaskId, text: z.string() });
export type TaskCatchupHead = z.infer<typeof TaskCatchupHead>;
