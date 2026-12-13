import { apiPaths, ListCommandsResponse } from '@modelboard/shared';
import type { CommandGateway } from '../ports/commandGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpCommandGateway = (http: HttpClient): CommandGateway => ({
  async listCommands(projectId, account) {
    const path = apiPaths.projectCommands(projectId, account);
    return (await http.get(path, ListCommandsResponse)).commands;
  },
});
