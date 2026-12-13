import Bot from '@lucide/svelte/icons/bot';
import FileCode from '@lucide/svelte/icons/file-code';
import FileDiff from '@lucide/svelte/icons/file-diff';
import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
import StickyNote from '@lucide/svelte/icons/sticky-note';
import { diffLabel, type CanvasItem } from '@modelboard/shared';
import type { WindowTitle } from '../components/types.ts';
import { activityLabel } from '../lib/core/agentStatus.ts';
import { itemLabel } from '../lib/core/itemChips.ts';
import type { BoardItemContext } from './types.ts';

/** The accessible name of a zoomed-out window, e.g. `Agent: Fix login, Needs you`. */
export const cardLabel = (item: CanvasItem, ctx: BoardItemContext): string => {
  if (item.kind === 'agent') {
    const chat = ctx.agentChat(item.data.agentId);
    return `Agent: ${chat.agent.title}, ${activityLabel(chat.activity, chat.agent.status)}`;
  }
  if (item.kind === 'diff') return `Diff: ${diffLabel(item.data)}`;
  const kind = { note: 'Note', file: 'File', github: 'GitHub' }[item.kind];
  return `${kind}: ${itemLabel(item, () => null).title}`;
};

const ICONS = {
  agent: Bot,
  note: StickyNote,
  github: GitPullRequest,
  file: FileCode,
  diff: FileDiff,
};

/** What a window shows when the board is too far out for any of its content. */
export const cardTitle = (item: CanvasItem, ctx: BoardItemContext): WindowTitle => ({
  icon: ICONS[item.kind],
  title: itemLabel(item, (id) => ctx.agentChat(id).agent.title).title,
  background: item.kind === 'note' ? `var(--note-${item.data.color})` : null,
});
