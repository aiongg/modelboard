import type { Effort } from '@modelboard/shared';

export interface RunChoice {
  readonly model: string;
  readonly effort: Effort;
}

/**
 * What Undo goes back to after `patch` is applied to `current`. While an earlier change's Undo
 * still shows (`held`), it keeps going back to before that one. Null when the patch changes
 * nothing, so it offers no Undo.
 */
export const undoTarget = (
  current: RunChoice,
  patch: Partial<RunChoice>,
  held: RunChoice | null,
): RunChoice | null => {
  const next = { model: patch.model ?? current.model, effort: patch.effort ?? current.effort };
  if (next.model === current.model && next.effort === current.effort) return held;
  const target = held ?? current;
  return target.model === next.model && target.effort === next.effort ? null : target;
};
