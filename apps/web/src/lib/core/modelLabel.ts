import type { Effort } from '@modelboard/shared';

const EFFORT_LETTERS: Record<Effort, string> = {
  low: 'L',
  medium: 'M',
  high: 'H',
  xhigh: 'X',
  max: 'Mx',
};

/**
 * The shortest label for a model and effort: the version number and a letter for the effort
 * ("5.5 M"). A name without a version stays whole.
 */
export const shortModelLabel = (displayName: string, effort: Effort): string => {
  const version = /\d+(?:\.\d+)*/.exec(displayName)?.[0];
  return `${version ?? displayName} ${EFFORT_LETTERS[effort]}`;
};
