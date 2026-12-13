import type { ProjectId, SearchHit } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

/** Most hits one search returns. */
export const SEARCH_LIMIT = 40;

export const makeSearchUseCases = ({ repos }: CoreDeps) => ({
  /** Tasks, cards and chats matching `query`, in every project or in `projectId`; best first. */
  search: (query: string, projectId?: ProjectId): Promise<SearchHit[]> =>
    repos.search.search(query, projectId, SEARCH_LIMIT),
});

export type SearchUseCases = ReturnType<typeof makeSearchUseCases>;
