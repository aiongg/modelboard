import type {
  HistoryAccountsResponse,
  HistoryChunksParams,
  HistoryChunksResponse,
  HistoryConversationResponse,
  HistoryConversationsParams,
  HistoryConversationsResponse,
  HistoryProjectsResponse,
  HistorySearchParams,
  HistorySearchResponse,
  HistorySimilarParams,
  HistorySimilarResponse,
  HistoryUsageParams,
  HistoryUsageResponse,
  MachineId,
} from '@modelboard/shared';

/**
 * Search and read a machine's earlier Claude conversations. `machine` names the instance asked;
 * `null` is this one. `signal` cancels a request. Rejects with `GatewayError`; code
 * `unavailable` means the machine has no index yet, with a message to show as it is.
 */
export interface HistoryGateway {
  search(
    machine: MachineId | null,
    params: HistorySearchParams,
    signal?: AbortSignal,
  ): Promise<HistorySearchResponse>;
  similar(
    machine: MachineId | null,
    params: HistorySimilarParams,
    signal?: AbortSignal,
  ): Promise<HistorySimilarResponse>;
  conversations(
    machine: MachineId | null,
    params: HistoryConversationsParams,
    signal?: AbortSignal,
  ): Promise<HistoryConversationsResponse>;
  conversation(
    machine: MachineId | null,
    id: string,
    signal?: AbortSignal,
  ): Promise<HistoryConversationResponse>;
  chunks(
    machine: MachineId | null,
    id: string,
    params: HistoryChunksParams,
    signal?: AbortSignal,
  ): Promise<HistoryChunksResponse>;
  projects(machine: MachineId | null): Promise<HistoryProjectsResponse>;
  accounts(machine: MachineId | null): Promise<HistoryAccountsResponse>;
  usage(
    machine: MachineId | null,
    params: HistoryUsageParams,
    signal?: AbortSignal,
  ): Promise<HistoryUsageResponse>;
}
