import type { EventPublisher } from '@modelboard/core';
import type { WorkspaceEvent, WorkspaceId } from '@modelboard/shared';

export type WorkspaceListener = (event: WorkspaceEvent) => void;
export type AnyWorkspaceListener = (workspaceId: WorkspaceId, event: WorkspaceEvent) => void;

interface Subscriber {
  listener: WorkspaceListener;
  /** Ends the subscriber's stream when the hub closes. */
  end: () => void;
}

/** Fans events out to the browsers watching each workspace. */
export class RealtimeHub implements EventPublisher {
  readonly #subscribers = new Map<WorkspaceId, Set<Subscriber>>();
  readonly #watchers = new Set<{ listener: AnyWorkspaceListener; end: () => void }>();

  publish(workspaceId: WorkspaceId, event: WorkspaceEvent): void {
    for (const s of this.#subscribers.get(workspaceId) ?? []) s.listener(event);
    for (const w of this.#watchers) w.listener(workspaceId, event);
  }

  /** Receives every workspace's events; `end` runs when the hub closes. */
  watchAll(listener: AnyWorkspaceListener, end: () => void): () => void {
    const watcher = { listener, end };
    this.#watchers.add(watcher);
    return () => {
      this.#watchers.delete(watcher);
    };
  }

  subscribe(workspaceId: WorkspaceId, listener: WorkspaceListener, end: () => void): () => void {
    let set = this.#subscribers.get(workspaceId);
    if (!set) {
      set = new Set();
      this.#subscribers.set(workspaceId, set);
    }
    const subscriber = { listener, end };
    set.add(subscriber);
    return () => {
      set.delete(subscriber);
      if (set.size === 0) this.#subscribers.delete(workspaceId);
    };
  }

  subscriberCount(workspaceId: WorkspaceId): number {
    return this.#subscribers.get(workspaceId)?.size ?? 0;
  }

  /** Ends every stream, so the server can close without waiting on them. */
  close(): void {
    for (const set of this.#subscribers.values()) for (const s of set) s.end();
    for (const w of [...this.#watchers]) w.end();
  }
}
