import type { Step, TranscriptGroup } from './transcript.ts';

/**
 * A chat shows only its last groups, and adds older ones as the user scrolls up: every group in
 * the page makes typing, streaming and layout slower in a long chat.
 */
export const WINDOW_GROUPS = 50;
/** Groups added at a time when the user nears the top of those shown. */
export const WINDOW_STEP = 50;
/** Groups shown above one the chat jumps to, so it does not sit at the very top. */
const JUMP_MARGIN = 5;

/** The index of the first group shown, out of `total`, while the last `limit` show. */
export const windowStart = (total: number, limit: number): number => Math.max(0, total - limit);

/** A limit that shows the group at `index` with a few above it, and never shows fewer. */
export const limitShowing = (total: number, limit: number, index: number): number =>
  Math.max(limit, total - Math.max(0, index - JUMP_MARGIN));

/**
 * The limit after the transcript grew by `added` groups. Pinned to the bottom, the window
 * moves down with it; scrolled up, it keeps its first group so what the user reads stays.
 */
export const limitAfterGrowth = (limit: number, added: number, stuck: boolean): number =>
  stuck || added <= 0 ? limit : limit + added;

const holdsStep = (steps: readonly Step[], toolUseId: string): boolean =>
  steps.some(
    (step) =>
      step.kind === 'tool' && (step.toolUseId === toolUseId || holdsStep(step.children, toolUseId)),
  );

/** The index of the group holding tool call `toolUseId`; -1 when none does. */
export const groupWithStep = (groups: readonly TranscriptGroup[], toolUseId: string): number =>
  groups.findIndex(
    (group) =>
      (group.kind === 'steps' && holdsStep(group.steps, toolUseId)) ||
      (group.kind === 'workflow' && holdsStep([group.step], toolUseId)),
  );
