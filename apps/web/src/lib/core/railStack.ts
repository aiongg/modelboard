import type { AgentId, EntryId, ItemId, TaskId } from '@modelboard/shared';

/**
 * What the context rail can show in place of the task's overview. The task view opens one with
 * `OpenInRail`; the rail keeps the ones opened before it on a back stack.
 */
export type RailTarget =
  /**
   * One of the task's cards, or a card of another task (`taskId`, so the rail can load that
   * task's cards).
   */
  | { readonly kind: 'card'; readonly cardId: ItemId; readonly taskId?: TaskId | undefined }
  /**
   * Lines of a project file, with the agent's note. Without `from`, the whole file. An empty
   * `path` is the project's root folder.
   */
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly from?: number | undefined;
      readonly to?: number | undefined;
      readonly note?: string | undefined;
    }
  /** The transcript of a sub-agent run, by the tool call that started it. */
  | { readonly kind: 'step'; readonly agentId: AgentId; readonly toolUseId: string }
  /** A session's transcript, read-only; scrolled to `entryId`, which is marked for a moment. */
  | {
      readonly kind: 'session';
      readonly agentId: AgentId;
      readonly entryId?: EntryId | undefined;
    }
  /** The task's handoffs, newest first. */
  | { readonly kind: 'handoffs' }
  /** A sub-task's overview, with a link to open it. */
  | { readonly kind: 'task'; readonly taskId: TaskId };

/** Shows `target` in the context rail, opening the rail if it is closed. */
export type OpenInRail = (target: RailTarget) => void;

/**
 * The rail's back stack: the targets opened over the overview, oldest first. Empty: the
 * overview shows.
 */
export type RailStack = readonly RailTarget[];

const sameTarget = (a: RailTarget, b: RailTarget): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** `target` shown on top; opening what already shows keeps the stack as it is. */
export const pushRail = (stack: RailStack, target: RailTarget): RailStack => {
  const top = stack.at(-1);
  return top && sameTarget(top, target) ? stack : [...stack, target];
};

/** One step back; from the first target, the overview. */
export const popRail = (stack: RailStack): RailStack => stack.slice(0, -1);
