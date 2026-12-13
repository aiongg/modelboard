import type { BoardEventPublisher, EventPublisher } from '@modelboard/core';
import type { BoardEvent, HostEvent, ProjectEvent, ProjectId } from '@modelboard/shared';

export type HostEventListener = (event: HostEvent) => void;

/** Project and board events from the host, for the api's event streams. */
export class HostEventBus implements EventPublisher, BoardEventPublisher {
  readonly #listeners = new Set<HostEventListener>();

  publish(projectId: ProjectId, event: ProjectEvent): void {
    for (const listener of this.#listeners) listener({ projectId, event });
  }

  publishBoard(event: BoardEvent): void {
    for (const listener of this.#listeners) listener({ board: event });
  }

  subscribe(listener: HostEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
