import type { ConfigChange, Effort, ModelOption } from '@modelboard/shared';

const EFFORT_LETTERS: Record<Effort, string> = {
  low: 'L',
  medium: 'M',
  high: 'H',
  xhigh: 'X',
  max: 'Mx',
};

/**
 * A short label for a model and effort: the model's name and version without a context-size
 * note, and a letter for the effort ("Sonnet 5.5 M").
 */
export const shortModelLabel = (displayName: string, effort: Effort): string =>
  `${displayName.replace(/\s*\(.*\)\s*$/, '').trim()} ${EFFORT_LETTERS[effort]}`;

/** A model's name without a context-size note ("Opus 5.5"); the id when the list lacks it. */
export const modelName = (models: readonly ModelOption[], id: string): string => {
  const name = models.find((m) => m.id === id)?.displayName;
  return name === undefined ? id : name.replace(/\s*\(.*\)\s*$/, '').trim();
};

/** The line for a model or effort change: "Model: Sonnet 5.5 → Opus 5.5 · Effort: medium → high". */
export const configChangeLine = (change: ConfigChange, name: (id: string) => string): string =>
  [
    change.model && `Model: ${name(change.model.from)} → ${name(change.model.to)}`,
    change.effort && `Effort: ${change.effort.from} → ${change.effort.to}`,
  ]
    .filter(Boolean)
    .join(' · ');
