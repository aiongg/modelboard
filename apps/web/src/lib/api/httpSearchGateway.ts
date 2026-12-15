import { apiPaths, SearchResponse } from '@modelboard/shared';
import type { SearchGateway } from '../ports/searchGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpSearchGateway = (http: HttpClient): SearchGateway => ({
  async search(q, project, signal) {
    const { hits } = await http.get(
      apiPaths.search({ q, ...(project !== undefined && { project }) }),
      SearchResponse,
      signal,
    );
    return hits;
  },
});
