import Bot from '@lucide/svelte/icons/bot';
import FileDiff from '@lucide/svelte/icons/file-diff';
import FileCode from '@lucide/svelte/icons/file-code';
import Folder from '@lucide/svelte/icons/folder';
import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import { diffLabel } from '@modelboard/shared';
import type { AgentItem, DiffItem, FileItem, GithubItem, NoteItem } from '@modelboard/shared';
import type { OverviewCardView } from '../components/types.ts';
import { activityLabel } from '../lib/core/agentStatus.ts';
import { itemLabel } from '../lib/core/itemChips.ts';
import { agentCardDetail } from '../lib/core/overview.ts';
import type { BoardItemContext } from './types.ts';

const plain = (
  kind: string,
  icon: OverviewCardView['icon'],
  title: string,
  subtitle: string | null = null,
  tint: string | null = null,
): OverviewCardView => ({
  name: `${kind}: ${title}`,
  icon,
  title,
  subtitle,
  status: null,
  detail: null,
  tint,
});

const noTitles = () => null;

export const agentCard = (item: AgentItem, ctx: BoardItemContext): OverviewCardView => {
  const chat = ctx.agentChat(item.data.agentId);
  const { title, status, turnStartedAt } = chat.agent;
  const activity = chat.activity;
  return {
    name: `Agent: ${title}, ${activityLabel(activity, status)}`,
    icon: Bot,
    title,
    subtitle: null,
    status: { activity, status, turnStartedAt },
    detail: agentCardDetail(chat.entries, chat.delta),
    tint: null,
  };
};

export const noteCard = (item: NoteItem): OverviewCardView =>
  plain(
    'Note',
    StickyNote,
    itemLabel(item, noTitles).title,
    null,
    `var(--note-${item.data.color})`,
  );

export const fileCard = (item: FileItem): OverviewCardView => {
  const { path } = item.data;
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null;
  return plain('File', path === '' ? Folder : FileCode, itemLabel(item, noTitles).title, folder);
};

export const githubCard = (item: GithubItem): OverviewCardView => {
  const count = item.data.items.length;
  return plain(
    'GitHub',
    GitPullRequest,
    item.data.repo,
    count === 0 ? null : count === 1 ? '1 issue or PR' : `${String(count)} issues and PRs`,
  );
};

export const diffCard = (item: DiffItem): OverviewCardView =>
  plain('Diff', FileDiff, diffLabel(item.data), item.data.path);
