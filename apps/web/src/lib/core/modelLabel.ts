import type { Effort } from '@modelboard/shared';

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
