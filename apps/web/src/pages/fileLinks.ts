import type { ItemId, Point, ProjectId } from '@modelboard/shared';
import type { AgentChatActions } from '../components/types.ts';
import { parseFileRef } from '../lib/core/fileRefs.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';

/**
 * What a chat does with file names in the agent's text: link the ones that name a file of the
 * project, and show a clicked one in a file window.
 * `shown` is told which window now shows the file.
 */
export const chatFileLinks = (
  board: Pick<BoardStore, 'openFile'>,
  projects: Pick<ProjectsStore, 'all'>,
  projectId: ProjectId,
  centre: () => Point,
  shown: (itemId: ItemId) => void,
): Pick<AgentChatActions, 'linkFile' | 'onOpenFile'> => ({
  linkFile: (text) => parseFileRef(text, projects.all.get(projectId)?.path ?? null),
  onOpenFile: (ref) => {
    const id = board.openFile(ref.path, ref.line ?? null, { beside: null, centre: centre() });
    if (id) shown(id);
  },
});
