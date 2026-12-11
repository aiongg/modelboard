import { apiPaths, WorkspaceEvent } from '@modelboard/shared';
import { reconnectDelay } from '../core/backoff.ts';
import type { ConnectWorkspaceEvents } from '../ports/workspaceEvents.ts';
import { onWake, type OnWake } from './wake.ts';

/** The parts of the browser's `EventSource` the stream uses. */
export interface EventSourceLike {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
}

export interface EventSourceStreamOptions {
  readonly createSource?: (url: string) => EventSourceLike;
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  readonly onWake?: OnWake;
}

const defaultSchedule = (fn: () => void, ms: number) => {
  const handle = setTimeout(fn, ms);
  return () => {
    clearTimeout(handle);
  };
};

/**
 * Workspace events over SSE. The browser's own retry gives up on an HTTP error (401, 503), so
 * every error closes the source and reconnects here with exponential backoff instead. A wake
 * skips the rest of the wait.
 */
export const createEventSourceStreams =
  (options: EventSourceStreamOptions = {}): ConnectWorkspaceEvents =>
  (workspaceId, handlers) => {
    const createSource = options.createSource ?? ((url) => new EventSource(url));
    const schedule = options.schedule ?? defaultSchedule;
    const url = apiPaths.workspaceEvents(workspaceId);
    let source: EventSourceLike | null = null;
    let cancelRetry: (() => void) | null = null;
    let failures = 0;
    let closed = false;

    const connect = () => {
      cancelRetry = null;
      const next = createSource(url);
      source = next;
      next.onopen = () => {
        failures = 0;
        handlers.onOpen();
      };
      next.onmessage = (message) => {
        let json: unknown;
        try {
          json = JSON.parse(message.data);
        } catch {
          json = undefined;
        }
        const parsed = WorkspaceEvent.safeParse(json);
        if (parsed.success) handlers.onEvent(parsed.data);
        else console.warn('Ignored an unreadable workspace event', parsed.error);
      };
      next.onerror = () => {
        next.close();
        if (closed || source !== next) return;
        source = null;
        failures += 1;
        cancelRetry = schedule(connect, reconnectDelay(failures));
      };
    };

    const stopListening = (options.onWake ?? onWake)(() => {
      if (!cancelRetry) return;
      cancelRetry();
      connect();
    });

    connect();
    return {
      close() {
        closed = true;
        stopListening();
        cancelRetry?.();
        source?.close();
        source = null;
      },
    };
  };
