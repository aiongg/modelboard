import { GITHUB_ITEMS_MAX } from '@modelboard/shared';
import type { GithubItemInfo } from '@modelboard/shared';

/** Numbers typed as `12, #15 20`: positive integers in order, without repeats. */
export const parseItemNumbers = (text: string): number[] => {
  const numbers = text
    .split(/[\s,]+/)
    .map((part) => part.replace(/^#/, ''))
    .filter((part) => /^[1-9]\d{0,8}$/.test(part))
    .map(Number);
  return [...new Set(numbers)];
};

/** The list with `typed` numbers appended, capped at the most a window may track. */
export const addItemNumbers = (items: readonly number[], typed: string): number[] =>
  [...new Set([...items, ...parseItemNumbers(typed)])].slice(0, GITHUB_ITEMS_MAX);

export type ItemTone = 'open' | 'closed' | 'merged' | 'draft';

/** How the state chip reads: the word and its colour. */
export const stateLabel = (item: GithubItemInfo): { text: string; tone: ItemTone } | null => {
  if (item.type === 'missing') return null;
  if (item.type === 'pull_request' && item.isDraft && item.state === 'open') {
    return { text: 'Draft', tone: 'draft' };
  }
  const text = item.state === 'open' ? 'Open' : item.state === 'merged' ? 'Merged' : 'Closed';
  return { text, tone: item.state };
};

export const REVIEW_TEXT = {
  approved: 'Approved',
  changes_requested: 'Changes requested',
  review_required: 'Review required',
  none: null,
} as const;

export const CI_TEXT = {
  passing: 'Checks passing',
  failing: 'Checks failing',
  pending: 'Checks running',
  none: null,
} as const;
