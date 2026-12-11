import type { EventPublisher } from '@modelboard/core';
import type { HostEvent, WorkspaceEvent, WorkspaceId } from '@modelboard/shared';

export type HostEventListener = (event: HostEvent) => void;

/** Workspace events from the host, for the api's event stream. */
export class HostEventBus implements EventPublisher {
  readonly #listeners = new Set<HostEventListener>();

  publish(workspaceId: WorkspaceId, event: WorkspaceEvent): void {
    for (const listener of this.#listeners) listener({ workspaceId, event });
  }

  subscribe(listener: HostEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
