import type { AgentId, ItemId } from '@modelboard/shared';
import { centreOf } from '../lib/core/viewport.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { ViewportStore } from '../lib/state/viewportStore.svelte.ts';

export type Board = Pick<BoardStore, 'items' | 'bringToFront' | 'commit'>;
export type Agents = Pick<AgentsStore, 'get' | 'attachItem'>;

/** Page actions on one workspace's board items, for the board and the full-screen chat. */
export const boardItemActions = (
  board: Board,
  agents: Agents,
  camera: Pick<ViewportStore, 'centreOn'>,
) => ({
  /** Pans to the item's window and raises it. False when it is not on the board. */
  focusItem(itemId: ItemId): boolean {
    const item = board.items.get(itemId);
    if (!item) return false;
    camera.centreOn(centreOf(item));
    board.bringToFront(item.id);
    board.commit(item.id);
    return true;
  },

  /**
   * Attaches a board item to the agent's draft message, whether its window is open in full or
   * as a preview. False when the item is not on this board, is the agent's own window, is
   * attached already, or the draft is full.
   */
  attachItem(agentId: AgentId, itemId: ItemId): boolean {
    const item = board.items.get(itemId);
    if (!item) return false;
    if (item.kind === 'agent' && item.data.agentId === agentId) return false;
    return agents.attachItem(agentId, itemId);
  },
});

export type BoardItemActions = ReturnType<typeof boardItemActions>;
