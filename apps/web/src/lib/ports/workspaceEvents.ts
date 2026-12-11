import type { WorkspaceId, WorkspaceEvent } from '@modelboard/shared';

export interface WorkspaceEventHandlers {
  /** The stream is (re)connected; anything sent while it was down is lost. */
  readonly onOpen: () => void;
  readonly onEvent: (event: WorkspaceEvent) => void;
}

/** A live stream of one workspace's events; `close` stops it for good. */
export interface WorkspaceEventStream {
  close(): void;
}

/** Opens a stream that keeps reconnecting until closed. */
export type ConnectWorkspaceEvents = (
  workspaceId: WorkspaceId,
  handlers: WorkspaceEventHandlers,
) => WorkspaceEventStream;
