import type { ProjectId, ProjectEvent } from '@modelboard/shared';

export interface ProjectEventHandlers {
  /** The stream is (re)connected; anything sent while it was down is lost. */
  readonly onOpen: () => void;
  readonly onEvent: (event: ProjectEvent) => void;
}

/** A live stream of one project's events; `close` stops it for good. */
export interface ProjectEventStream {
  close(): void;
}

/** Opens a stream that keeps reconnecting until closed. */
export type ConnectProjectEvents = (
  projectId: ProjectId,
  handlers: ProjectEventHandlers,
) => ProjectEventStream;
