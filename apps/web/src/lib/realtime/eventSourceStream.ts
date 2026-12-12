import {
  apiPaths,
  ChatActivitySnapshot,
  machineApiPath,
  WorkspaceEvent,
  type MachineId,
} from '@modelboard/shared';
import type { z } from 'zod';
import { reconnectDelay } from '../core/backoff.ts';
import type { ConnectChatActivity } from '../ports/chatActivity.ts';
import type { MachineRoutes } from '../ports/machines.ts';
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
  /**
   * A connection to `machine` (`null`: this instance) failed before it opened. `EventSource`
   * hides the HTTP status, so this is where the app can make a request that tells a 401, or a
   * machine that can't be reached, apart.
   */
  readonly onConnectFailed?: (machine: MachineId | null) => void;
  /** Where each stream lives; without it every stream is this instance's. */
  readonly routes?: MachineRoutes;
}

const defaultSchedule = (fn: () => void, ms: number) => {
  const handle = setTimeout(fn, ms);
  return () => {
    clearTimeout(handle);
  };
};

/**
 * Messages of one SSE url, each parsed with `schema`. The browser's own retry gives up on an
 * HTTP error (401, 503), so every error closes the source and reconnects here with exponential
 * backoff instead. A wake skips the rest of the wait. `url` is asked again on every connect, as
 * the machine an id lives on may become known meanwhile.
 */
const openEventSource = <T>(
  url: () => string,
  machine: () => MachineId | null,
  schema: z.ZodType<T>,
  handlers: { readonly onOpen: () => void; readonly onEvent: (event: T) => void },
  options: EventSourceStreamOptions,
): { close(): void } => {
  const createSource = options.createSource ?? ((url) => new EventSource(url));
  const schedule = options.schedule ?? defaultSchedule;
  let source: EventSourceLike | null = null;
  let cancelRetry: (() => void) | null = null;
  let failures = 0;
  let closed = false;

  const connect = () => {
    cancelRetry = null;
    const next = createSource(url());
    source = next;
    let opened = false;
    next.onopen = () => {
      opened = true;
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
      const parsed = schema.safeParse(json);
      if (parsed.success) handlers.onEvent(parsed.data);
      else console.warn(`Ignored an unreadable event from ${url()}`, parsed.error);
    };
    next.onerror = () => {
      next.close();
      if (closed || source !== next) return;
      source = null;
      if (!opened) options.onConnectFailed?.(machine());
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

/** Ids an event brings that later requests are about. */
const eventIds = (event: WorkspaceEvent): string[] => {
  switch (event.type) {
    case 'board.item_upserted':
      return [event.item.id];
    case 'agent.upserted':
      return [event.agent.id];
    default:
      return [];
  }
};

/** Workspace events over SSE, reconnecting until closed. */
export const createEventSourceStreams =
  (options: EventSourceStreamOptions = {}): ConnectWorkspaceEvents =>
  (workspaceId, handlers) => {
    const path = apiPaths.workspaceEvents(workspaceId);
    return openEventSource(
      () => options.routes?.path(path) ?? path,
      () => options.routes?.machineOf(workspaceId) ?? null,
      WorkspaceEvent,
      {
        onOpen: handlers.onOpen,
        onEvent: (event) => {
          options.routes?.follow(workspaceId, eventIds(event));
          handlers.onEvent(event);
        },
      },
      options,
    );
  };

/**
 * Chat activity of every workspace on one machine (`null`: this instance) over SSE; every
 * (re)connect starts with a whole snapshot.
 */
export const createChatActivityStream =
  (options: EventSourceStreamOptions = {}): ConnectChatActivity =>
  (onSnapshot, machine: MachineId | null = null) => {
    const path = apiPaths.chatActivity();
    const url = machine === null ? path : machineApiPath(machine, path);
    return openEventSource(
      () => url,
      () => machine,
      ChatActivitySnapshot,
      {
        onOpen: () => undefined,
        onEvent: (snapshot) => {
          options.routes?.assign(
            machine,
            snapshot.chats.flatMap((c) => [c.id, c.workspaceId]),
          );
          onSnapshot(snapshot.chats, snapshot.workspaces);
        },
      },
      options,
    );
  };
