import type { TaskCatchup } from '@modelboard/shared';

/** The task view's "Since you were here": nothing, only the refresh button, or the text. */
export type CatchupShape = 'hidden' | 'header' | 'text';

/** No text and no chat: nothing to catch up on, so no section. No text yet but a chat: the owner can ask. */
export const catchupShape = (catchup: TaskCatchup | null, chatCount: number): CatchupShape =>
  catchup !== null && catchup.text.trim() !== '' ? 'text' : chatCount > 0 ? 'header' : 'hidden';

/** `MD-58`, `MD-40.3`: a project key and a task path. */
export const TASK_KEY = /\b[A-Z]{2,4}-[1-9]\d*(?:\.[1-9]\d*)*\b/g;
