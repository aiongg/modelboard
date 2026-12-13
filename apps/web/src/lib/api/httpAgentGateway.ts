import { AgentResponse, apiPaths, ListEntriesResponse } from '@modelboard/shared';
import type { AgentGateway } from '../ports/agentGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpAgentGateway = (http: HttpClient): AgentGateway => ({
  async update(id, patch) {
    return (await http.patch(apiPaths.agent(id), patch, AgentResponse)).agent;
  },
  async listEntries(id, after) {
    return (await http.get(apiPaths.agentEntries(id, after), ListEntriesResponse)).entries;
  },
  async listStepEntries(id, toolUseId) {
    return (await http.get(apiPaths.agentStepEntries(id, toolUseId), ListEntriesResponse)).entries;
  },
  sendMessage: (id, input) => http.postEmpty(apiPaths.agentMessages(id), input),
  interrupt: (id) => http.postEmpty(apiPaths.agentInterrupt(id)),
  decide: (id, requestId, input) => http.postEmpty(apiPaths.agentPermission(id, requestId), input),
});
