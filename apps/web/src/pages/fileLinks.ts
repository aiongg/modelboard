import type { ProjectId } from '@modelboard/shared';
import type { AgentChatActions, OpenInRail } from '../components/types.ts';
import { parseFileRef } from '../lib/core/fileRefs.ts';
import type { ProjectsStore } from '../lib/state/projectsStore.svelte.ts';

/**
 * What a chat does with file names in the agent's text: link the ones that name a file of the
 * project, and show a clicked one in the context rail. Without a rail (a chat with no task) a
 * click does nothing.
 */
export const chatFileLinks = (
  projects: Pick<ProjectsStore, 'all'>,
  projectId: ProjectId,
  openInRail: OpenInRail | undefined,
): Pick<AgentChatActions, 'linkFile' | 'onOpenFile'> => ({
  linkFile: (text) => parseFileRef(text, projects.all.get(projectId)?.path ?? null),
  onOpenFile: (ref) => {
    openInRail?.({ kind: 'file', path: ref.path, from: ref.line, to: ref.line });
  },
});
