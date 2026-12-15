import { apiPaths, McpServerListResponse, SecretListResponse } from '@modelboard/shared';
import type { McpGateway } from '../ports/mcpGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpMcpGateway = (http: HttpClient): McpGateway => ({
  listServers: () => http.get(apiPaths.mcpServers(), McpServerListResponse),
  setServer: (id, input) => http.putEmpty(apiPaths.mcpServer(id), input),
  removeServer: (id) => http.delete(apiPaths.mcpServer(id)),
  listKeys: async () => (await http.get(apiPaths.secrets(), SecretListResponse)).secrets,
  setKey: (id, input) => http.putEmpty(apiPaths.secret(id), input),
  removeKey: (id) => http.delete(apiPaths.secret(id)),
});
