import { apiPaths, FolderTreeResponse, type FolderOpInput } from '@modelboard/shared';
import type { ProjectFolderGateway } from '../ports/projectFolderGateway.ts';
import type { HttpClient } from './httpClient.ts';

/** Folders are this instance's own, so they never go to a machine. */
export const createHttpProjectFolderGateway = (http: HttpClient): ProjectFolderGateway => ({
  async getTree() {
    return (await http.on(null).get(apiPaths.projectFolders(), FolderTreeResponse)).tree;
  },
  async apply(op) {
    const body: FolderOpInput = { op };
    return (await http.on(null).post(apiPaths.projectFoldersOps(), body, FolderTreeResponse)).tree;
  },
});
