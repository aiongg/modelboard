import {
  apiPaths,
  BoardEvent,
  ChatActivitySnapshot,
  TaskFeedMessage,
  machineApiPath,
  ProjectEvent,
  type MachineId,
} from '@modelboard/shared';
import type { z } from 'zod';
import { reconnectDelay } from '../core/backoff.ts';
import type { ConnectChatActivity } from '../ports/chatActivity.ts';
import type { MachineRoutes } from '../ports/machines.ts';
import type { ConnectProjectEvents } from '../ports/projectEvents.ts';
import type { ConnectBoardEvents, ConnectTaskFeed } from '../ports/taskGateway.ts';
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
const eventIds = (event: ProjectEvent): string[] => {
  switch (event.type) {
    case 'board.item_upserted':
      return [event.item.id];
    case 'agent.upserted':
      return [event.agent.id];
    default:
      return [];
  }
};

/** Project events over SSE, reconnecting until closed. */
export const createEventSourceStreams =
  (options: EventSourceStreamOptions = {}): ConnectProjectEvents =>
  (projectId, handlers) => {
    const path = apiPaths.projectEvents(projectId);
    return openEventSource(
      () => options.routes?.path(path) ?? path,
      () => options.routes?.machineOf(projectId) ?? null,
      ProjectEvent,
      {
        onOpen: handlers.onOpen,
        onEvent: (event) => {
          options.routes?.follow(projectId, eventIds(event));
          handlers.onEvent(event);
        },
      },
      options,
    );
  };

/**
 * Chat activity of every project on one machine (`null`: this instance) over SSE; every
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
            snapshot.chats.flatMap((c) => [c.id, c.projectId]),
          );
          onSnapshot(snapshot.chats, snapshot.projects);
        },
      },
      options,
    );
  };

/** Ids a task feed message brings, which later requests name. */
const feedIds = (message: TaskFeedMessage): string[] => {
  switch (message.type) {
    case 'snapshot':
      return [
        ...message.tasks.flatMap((t) => [t.id, t.projectId]),
        ...message.asks.map((a) => a.id),
        ...message.sessions.map((s) => s.id),
        ...message.chats.flatMap((c) => [c.id, c.projectId]),
        ...message.briefs.map((b) => b.itemId),
      ];
    case 'task.upserted':
      return [message.task.id];
    case 'ask.upserted':
      return [message.ask.id];
    case 'agent.upserted':
      return [message.agent.id];
    case 'brief.upserted':
      return [message.brief.itemId];
    case 'task.event':
      return [];
  }
};

/** Every project's open tasks on one machine (`null`: this instance) over SSE. */
export const createTaskFeedStream =
  (options: EventSourceStreamOptions = {}): ConnectTaskFeed =>
  (handlers, machine: MachineId | null = null) => {
    const path = apiPaths.taskFeed();
    const url = machine === null ? path : machineApiPath(machine, path);
    return openEventSource(
      () => url,
      () => machine,
      TaskFeedMessage,
      {
        onOpen: handlers.onOpen,
        onEvent: (message) => {
          if (machine !== null) options.routes?.assign(machine, feedIds(message));
          handlers.onMessage(message);
        },
      },
      options,
    );
  };

/** The board's slot changes on this instance over SSE. */
export const createBoardEventStream =
  (options: EventSourceStreamOptions = {}): ConnectBoardEvents =>
  (handlers) => {
    const path = apiPaths.boardEvents();
    return openEventSource(
      () => path,
      () => null,
      BoardEvent,
      { onOpen: handlers.onOpen, onEvent: handlers.onMessage },
      options,
    );
  };
