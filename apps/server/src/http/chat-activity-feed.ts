import type { ChatActivitySnapshot, ProjectEvent } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { RealtimeHub } from './realtime-hub.ts';
import { SnapshotFeed } from './snapshot-feed.ts';

/** What a snapshot holds, read from the use cases. */
export const loadChatActivitySnapshot =
  (useCases: {
    agents: { listChatActivity: () => Promise<ChatActivitySnapshot['chats']> };
    projects: { listProjects: () => Promise<ChatActivitySnapshot['projects']> };
  }) =>
  async (): Promise<ChatActivitySnapshot> => {
    const [chats, projects] = await Promise.all([
      useCases.agents.listChatActivity(),
      useCases.projects.listProjects(),
    ]);
    return { chats, projects };
  };

/** Events that can change a chat's status, turns or title, or the tabs. */
const touchesActivity = (event: ProjectEvent): boolean =>
  event.type === 'agent.upserted' || event.type === 'project.upserted';

/** Chat activity across every project, for the navigation. */
export class ChatActivityFeed extends SnapshotFeed<ChatActivitySnapshot> {
  constructor(
    hub: RealtimeHub,
    load: () => Promise<ChatActivitySnapshot>,
    logger: Logger,
    delayMs?: number,
  ) {
    super(hub, logger, { load, touches: touchesActivity, delayMs });
  }
}
