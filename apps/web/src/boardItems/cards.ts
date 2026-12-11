import { diffLabel, type BoardItem } from '@modelboard/shared';
import { activityLabel } from '../lib/core/agentStatus.ts';
import { itemLabel } from '../lib/core/itemChips.ts';
import type { BoardItemContext } from './types.ts';

/** The accessible name of a zoomed-out window, e.g. `Agent: Fix login, Needs you`. */
export const cardLabel = (item: BoardItem, ctx: BoardItemContext): string => {
  if (item.kind === 'agent') {
    const chat = ctx.agentChat(item.data.agentId);
    return `Agent: ${chat.agent.title}, ${activityLabel(chat.activity, chat.agent.status)}`;
  }
  if (item.kind === 'diff') return `Diff: ${diffLabel(item.data)}`;
  const kind = { note: 'Note', file: 'File', github: 'GitHub' }[item.kind];
  return `${kind}: ${itemLabel(item, () => null).title}`;
};
