import type { EventPublisher } from '@modelboard/core';
import type { HostEvent, ProjectEvent, ProjectId } from '@modelboard/shared';

export type HostEventListener = (event: HostEvent) => void;

/** Project events from the host, for the api's event stream. */
export class HostEventBus implements EventPublisher {
  readonly #listeners = new Set<HostEventListener>();

  publish(projectId: ProjectId, event: ProjectEvent): void {
    for (const listener of this.#listeners) listener({ projectId, event });
  }

  subscribe(listener: HostEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
