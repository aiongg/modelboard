import type { ProjectId, SearchHit } from '@modelboard/shared';

/**
 * Server search over the tasks, cards and chats the hub holds. Hits come best first. `signal`
 * cancels a request. Rejects with `GatewayError`.
 */
export interface SearchGateway {
  search(query: string, project: ProjectId | undefined, signal?: AbortSignal): Promise<SearchHit[]>;
}
