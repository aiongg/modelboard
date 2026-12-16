import type { FolderOp, FolderTree } from '@modelboard/shared';

/** The owner's project folders on this instance. */
export interface ProjectFolderGateway {
  getTree(): Promise<FolderTree>;
  /** Applies one op and answers the tree after it; repeating an op changes nothing. */
  apply(op: FolderOp): Promise<FolderTree>;
}
