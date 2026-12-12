import { GITHUB_ITEMS_MAX } from '@modelboard/shared';
import type {
  GithubCheckState,
  GithubDetail,
  GithubItemInfo,
  GithubReviewState,
} from '@modelboard/shared';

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
  none: 'No checks',
} as const;

const count = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** `+12 −3 · 2 files` */
export const sizeText = (pr: { additions: number; deletions: number; changedFiles: number }) =>
  `+${String(pr.additions)} \u2212${String(pr.deletions)} \u00b7 ${count(pr.changedFiles, 'file')}`;

export type GithubGroupId = 'attention' | 'open' | 'draft' | 'done';

export const GROUP_TITLES: Record<GithubGroupId, string> = {
  attention: 'Needs attention',
  open: 'Open',
  draft: 'Draft',
  done: 'Done',
};

const GROUP_ORDER: readonly GithubGroupId[] = ['attention', 'open', 'draft', 'done'];

/** One tracked number and what GitHub said about it; null until the first answer. */
export interface GithubEntry {
  number: number;
  info: GithubItemInfo | null;
}

export interface GithubGroup {
  id: GithubGroupId;
  entries: GithubEntry[];
}

export interface GithubFilter {
  /** Matches the title, the number (with or without `#`) and label names, ignoring case. */
  text: string;
  kind: 'all' | 'pull_request' | 'issue';
  ciFailing: boolean;
}

export const NO_FILTER: GithubFilter = { text: '', kind: 'all', ciFailing: false };

export const isFiltering = (filter: GithubFilter): boolean =>
  filter.text.trim() !== '' || filter.kind !== 'all' || filter.ciFailing;

/**
 * Open, non-draft PRs that someone has to act on: checks failing, changes requested, or a
 * conflict with the base branch. Drafts stay in Draft, where failing checks are expected.
 */
export const groupOf = (info: GithubItemInfo | null): GithubGroupId => {
  // Not loaded yet or not found: kept in sight so it can be removed.
  if (info === null || info.type === 'missing') return 'open';
  if (info.state !== 'open') return 'done';
  if (info.type === 'issue') return 'open';
  if (info.isDraft) return 'draft';
  const attention =
    info.ci.state === 'failing' ||
    info.reviewDecision === 'changes_requested' ||
    info.mergeable === 'conflicting';
  return attention ? 'attention' : 'open';
};

const matches = ({ number, info }: GithubEntry, filter: GithubFilter): boolean => {
  if (filter.kind !== 'all' && info?.type !== filter.kind) return false;
  if (filter.ciFailing && (info?.type !== 'pull_request' || info.ci.state !== 'failing')) {
    return false;
  }
  const text = filter.text.trim().toLowerCase().replace(/^#/, '');
  if (text === '') return true;
  if (String(number).includes(text)) return true;
  if (info === null || info.type === 'missing') return false;
  return (
    info.title.toLowerCase().includes(text) ||
    info.labels.some((label) => label.name.toLowerCase().includes(text))
  );
};

const updatedMs = (info: GithubItemInfo | null): number =>
  info !== null && info.type !== 'missing' && info.updatedAt !== null
    ? Date.parse(info.updatedAt)
    : -Infinity;

/**
 * The entries that pass `filter`, in groups in the order Needs attention, Open, Draft, Done,
 * leaving out empty groups. Within a group the most recently updated come first; entries
 * without an update time keep the list's order, after the rest.
 */
export const groupItems = (
  numbers: readonly number[],
  infoByNumber: ReadonlyMap<number, GithubItemInfo>,
  filter: GithubFilter,
): GithubGroup[] => {
  const byGroup = new Map<GithubGroupId, GithubEntry[]>(GROUP_ORDER.map((id) => [id, []]));
  for (const number of numbers) {
    const entry = { number, info: infoByNumber.get(number) ?? null };
    if (matches(entry, filter)) byGroup.get(groupOf(entry.info))?.push(entry);
  }
  return GROUP_ORDER.map((id) => ({
    id,
    // `toSorted` is stable, so equal times keep the list's order.
    entries: (byGroup.get(id) ?? []).toSorted((a, b) => {
      const diff = updatedMs(b.info) - updatedMs(a.info);
      return Number.isNaN(diff) ? 0 : diff;
    }),
  })).filter((group) => group.entries.length > 0);
};

export type RowTab = 'summary' | 'comments' | 'files';

export const ROW_TAB_LABELS: Record<RowTab, string> = {
  summary: 'Summary',
  comments: 'Comments',
  files: 'Files',
};

/** The tabs an expanded row offers, in order; the strip shows once there is more than one. */
export const ROW_TABS: readonly RowTab[] = ['summary', 'comments', 'files'];

/** Files is for pull requests only. */
export const rowTabs = (type: GithubItemInfo['type'] | null): readonly RowTab[] =>
  ROW_TABS.filter((tab) => tab !== 'files' || type === 'pull_request');

/** Below this window width an opened file's diff takes the whole window. */
export const FILES_FULL_BELOW_PX = 560;
/** From this window width the file list and the opened diff sit side by side. */
export const FILES_SIDE_BY_SIDE_PX = 900;

/** How a PR's Files tab shows an opened file's diff, by the window's width. */
export const filesLayout = (width: number): 'full' | 'stacked' | 'side' =>
  width < FILES_FULL_BELOW_PX ? 'full' : width < FILES_SIDE_BY_SIDE_PX ? 'stacked' : 'side';

export const REVIEW_STATE_TEXT: Record<GithubReviewState, string> = {
  approved: 'Approved',
  changes_requested: 'Changes requested',
  commented: 'Reviewed',
  dismissed: 'Dismissed',
  pending: 'Pending',
};

export const CHECK_TEXT: Record<GithubCheckState, string> = {
  passing: 'Passed',
  failing: 'Failed',
  pending: 'Running',
  skipped: 'Skipped',
};

/** A comment or a review in the Comments tab. */
export interface TimelineEntry {
  author: string | null;
  /** ISO time it was posted. */
  at: string;
  body: string;
  /** Set for reviews. */
  review: GithubReviewState | null;
}

/**
 * Comments and reviews, oldest first. Left out: reviews not submitted yet, and reviews with
 * neither text nor a verdict (their content is comments on lines of code).
 */
export const detailTimeline = (detail: GithubDetail): TimelineEntry[] => {
  const entries: TimelineEntry[] = detail.comments.map((c) => ({
    author: c.author,
    at: c.createdAt,
    body: c.body,
    review: null,
  }));
  for (const r of detail.reviews) {
    if (r.submittedAt === null) continue;
    if (r.state === 'commented' && r.body.trim() === '') continue;
    entries.push({ author: r.author, at: r.submittedAt, body: r.body, review: r.state });
  }
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
};

/** Lists longer than this render only the rows near the visible part. */
export const WINDOWING_MIN_ROWS = 30;

export interface RowWindow {
  /** First row to render. */
  start: number;
  /** One past the last row to render. */
  end: number;
  /** Space standing in for the rows before `start`, and after `end`, in px. */
  before: number;
  after: number;
}

/**
 * Which of a list's rows to render: those within `overscan` px of the visible part
 * `[viewTop, viewTop + viewHeight)`. `listTop` is where the list starts, in the same
 * coordinates as `viewTop`.
 */
export const windowRows = (
  heights: readonly number[],
  listTop: number,
  viewTop: number,
  viewHeight: number,
  overscan: number,
): RowWindow => {
  const from = viewTop - overscan;
  const to = viewTop + viewHeight + overscan;
  let top = listTop;
  let start = heights.length;
  let end = heights.length;
  let before = 0;
  for (const [index, height] of heights.entries()) {
    const bottom = top + height;
    if (start === heights.length && bottom > from) {
      start = index;
      before = top - listTop;
    }
    if (top >= to) {
      end = index;
      break;
    }
    top = bottom;
  }
  if (start === heights.length) before = top - listTop;
  end = Math.max(start, end);
  const after = heights.slice(end).reduce((sum, h) => sum + h, 0);
  return { start, end, before, after };
};

/**
 * The first sentence of an AI summary, which a row shows under its title: up to the first
 * sentence end or line break.
 */
export const summaryGist = (text: string): string => {
  const trimmed = text.trim();
  const end = /[.!?](?=\s)|\n/.exec(trimmed);
  return end ? trimmed.slice(0, end.index + (end[0] === '\n' ? 0 : 1)).trim() : trimmed;
};
