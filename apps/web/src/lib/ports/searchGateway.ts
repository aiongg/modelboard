import type { MachineId, ProjectId, SearchHit } from '@modelboard/shared';

/**
 * Server search over tasks, cards and chats of one instance: `machine` names it, `null` is this
 * one. Hits come best first. `signal` cancels a request. Rejects with `GatewayError`.
 */
export interface SearchGateway {
  search(
    machine: MachineId | null,
    query: string,
    project: ProjectId | undefined,
    signal?: AbortSignal,
  ): Promise<SearchHit[]>;
}
