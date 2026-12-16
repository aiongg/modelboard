import type { AgentEntry, Effort } from '@modelboard/shared';

export interface RunChoice {
  readonly model: string;
  readonly effort: Effort;
}

/**
 * The model and effort the chat started on: the `from` of the first change of each field in the
 * transcript. A field that never changed keeps its current value.
 */
export const originalRun = (entries: readonly AgentEntry[], current: RunChoice): RunChoice => {
  let model: string | undefined;
  let effort: Effort | undefined;
  for (const entry of entries) {
    if (entry.kind !== 'notice') continue;
    model ??= entry.config?.model?.from;
    effort ??= entry.config?.effort?.from;
  }
  return { model: model ?? current.model, effort: effort ?? current.effort };
};
