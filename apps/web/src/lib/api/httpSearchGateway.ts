import { apiPaths, SearchResponse } from '@modelboard/shared';
import type { MachineRoutes } from '../ports/machines.ts';
import type { SearchGateway } from '../ports/searchGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpSearchGateway = (
  http: HttpClient,
  routes?: MachineRoutes,
): SearchGateway => ({
  async search(machine, q, project, signal) {
    const { hits } = await http
      .on(machine)
      .get(
        apiPaths.search({ q, ...(project !== undefined && { project }) }),
        SearchResponse,
        signal,
      );
    // A hit opens a task or chat that no listing may have brought yet.
    if (machine !== null) {
      routes?.assign(
        machine,
        hits.flatMap((h) => [h.id, h.projectId, ...(h.taskId ? [h.taskId] : [])]),
      );
    }
    return hits;
  },
});
