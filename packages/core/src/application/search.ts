import { parseTaskKey, taskKey } from '@modelboard/shared';
import type { ProjectId, SearchHit } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

/** Most hits one search returns. */
export const SEARCH_LIMIT = 40;

export const makeSearchUseCases = ({ repos }: CoreDeps) => ({
  /**
   * Tasks, cards and chats matching `query`, in every project or in `projectId`; best first. A
   * query that is a task key, current or earlier, finds that task first.
   */
  search: async (query: string, projectId?: ProjectId): Promise<SearchHit[]> => {
    const key = parseTaskKey(query);
    const [byKey, hits] = await Promise.all([
      key ? repos.tasks.findByKey(key.projectKey, key.path) : [],
      repos.search.search(query, projectId, SEARCH_LIMIT),
    ]);
    const exact: SearchHit[] = byKey
      .filter((t) => projectId === undefined || t.projectId === projectId)
      .map((t) => ({
        kind: 'task',
        id: t.id,
        taskId: t.id,
        projectId: t.projectId,
        title: t.title,
        snippet: key ? taskKey(key.projectKey, t) : '',
      }));
    const found = new Set(exact.map((h) => h.id));
    return [...exact, ...hits.filter((h) => h.kind !== 'task' || !found.has(h.id))].slice(
      0,
      SEARCH_LIMIT,
    );
  },
});

export type SearchUseCases = ReturnType<typeof makeSearchUseCases>;
