import {
  apiPaths,
  HistoryAccountsResponse,
  HistoryChunksResponse,
  HistoryConversationResponse,
  HistoryConversationsResponse,
  HistoryProjectsResponse,
  HistorySearchResponse,
  HistorySimilarResponse,
  HistoryUsageResponse,
} from '@modelboard/shared';
import type { HistoryGateway } from '../ports/historyGateway.ts';
import type { HttpClient } from './httpClient.ts';

/** `http` needs a timeout past the 20 s a meaning search may take before it falls back. */
export const createHttpHistoryGateway = (http: HttpClient): HistoryGateway => ({
  search: (machine, params, signal) =>
    http.on(machine).get(apiPaths.historySearch(params), HistorySearchResponse, signal),
  similar: (machine, params, signal) =>
    http.on(machine).get(apiPaths.historySimilar(params), HistorySimilarResponse, signal),
  conversations: (machine, params, signal) =>
    http
      .on(machine)
      .get(apiPaths.historyConversations(params), HistoryConversationsResponse, signal),
  conversation: (machine, id, signal) =>
    http.on(machine).get(apiPaths.historyConversation(id), HistoryConversationResponse, signal),
  chunks: (machine, id, params, signal) =>
    http.on(machine).get(apiPaths.historyChunks(id, params), HistoryChunksResponse, signal),
  projects: (machine) => http.on(machine).get(apiPaths.historyProjects(), HistoryProjectsResponse),
  accounts: (machine) => http.on(machine).get(apiPaths.historyAccounts(), HistoryAccountsResponse),
  usage: (machine, params, signal) =>
    http.on(machine).get(apiPaths.historyUsage(params), HistoryUsageResponse, signal),
});
