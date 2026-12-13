import type { BoardEventPublisher, EventPublisher } from '@modelboard/core';
import type { BoardEvent, ProjectEvent, ProjectId } from '@modelboard/shared';

export type ProjectListener = (event: ProjectEvent) => void;
export type AnyProjectListener = (projectId: ProjectId, event: ProjectEvent) => void;

interface Subscriber {
  listener: ProjectListener;
  /** Ends the subscriber's stream when the hub closes. */
  end: () => void;
}

/** Fans events out to the browsers watching each project, and the board's to those watching it. */
export class RealtimeHub implements EventPublisher, BoardEventPublisher {
  readonly #subscribers = new Map<ProjectId, Set<Subscriber>>();
  readonly #watchers = new Set<{ listener: AnyProjectListener; end: () => void }>();
  readonly #boardWatchers = new Set<{ listener: (event: BoardEvent) => void; end: () => void }>();

  publishBoard(event: BoardEvent): void {
    for (const w of this.#boardWatchers) w.listener(event);
  }

  subscribeBoard(listener: (event: BoardEvent) => void, end: () => void): () => void {
    const watcher = { listener, end };
    this.#boardWatchers.add(watcher);
    return () => {
      this.#boardWatchers.delete(watcher);
    };
  }

  publish(projectId: ProjectId, event: ProjectEvent): void {
    for (const s of this.#subscribers.get(projectId) ?? []) s.listener(event);
    for (const w of this.#watchers) w.listener(projectId, event);
  }

  /** Receives every project's events; `end` runs when the hub closes. */
  watchAll(listener: AnyProjectListener, end: () => void): () => void {
    const watcher = { listener, end };
    this.#watchers.add(watcher);
    return () => {
      this.#watchers.delete(watcher);
    };
  }

  subscribe(projectId: ProjectId, listener: ProjectListener, end: () => void): () => void {
    let set = this.#subscribers.get(projectId);
    if (!set) {
      set = new Set();
      this.#subscribers.set(projectId, set);
    }
    const subscriber = { listener, end };
    set.add(subscriber);
    return () => {
      set.delete(subscriber);
      if (set.size === 0) this.#subscribers.delete(projectId);
    };
  }

  subscriberCount(projectId: ProjectId): number {
    return this.#subscribers.get(projectId)?.size ?? 0;
  }

  /** Ends every stream, so the server can close without waiting on them. */
  close(): void {
    for (const set of this.#subscribers.values()) for (const s of set) s.end();
    for (const w of [...this.#watchers]) w.end();
    for (const w of [...this.#boardWatchers]) w.end();
  }
}
