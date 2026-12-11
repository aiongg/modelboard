import type { AgentId, ItemId, Point, WorkspaceId } from '@modelboard/shared';
import type { AgentChatActions } from '../components/types.ts';
import { parseFileRef } from '../lib/core/fileRefs.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';

/**
 * What a chat does with file names in the agent's text: link the ones that name a file of the
 * workspace, and show a clicked one in a file window beside the agent's window.
 * `shown` is told which window now shows the file.
 */
export const chatFileLinks = (
  board: Pick<BoardStore, 'items' | 'openFile'>,
  workspaces: Pick<WorkspacesStore, 'all'>,
  workspaceId: WorkspaceId,
  agentId: AgentId,
  centre: () => Point,
  shown: (itemId: ItemId) => void,
): Pick<AgentChatActions, 'linkFile' | 'onOpenFile'> => ({
  linkFile: (text) => parseFileRef(text, workspaces.all.get(workspaceId)?.path ?? null),
  onOpenFile: (ref) => {
    const agentWindow = [...board.items.values()].find(
      (i) => i.kind === 'agent' && i.data.agentId === agentId,
    );
    const id = board.openFile(ref.path, ref.line ?? null, {
      beside: agentWindow?.id ?? null,
      centre: centre(),
    });
    if (id) shown(id);
  },
});
