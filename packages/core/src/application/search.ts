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
    const found = byKey.filter((t) => projectId === undefined || t.projectId === projectId);
    // A task found by an alias has another key now; the snippet shows the current one.
    const projects = await Promise.all(
      [...new Set(found.map((t) => t.projectId))].map((id) => repos.projects.findById(id)),
    );
    const keys = new Map(projects.flatMap((p) => (p ? [[p.id, p.taskKey] as const] : [])));
    const exact: SearchHit[] = found.map((t) => ({
      kind: 'task',
      id: t.id,
      taskId: t.id,
      projectId: t.projectId,
      title: t.title,
      snippet: taskKey(keys.get(t.projectId) ?? key?.projectKey ?? '?', t),
    }));
    const shown = new Set(exact.map((h) => h.id));
    return [...exact, ...hits.filter((h) => h.kind !== 'task' || !shown.has(h.id))].slice(
      0,
      SEARCH_LIMIT,
    );
  },
});

export type SearchUseCases = ReturnType<typeof makeSearchUseCases>;
