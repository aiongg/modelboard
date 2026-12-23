import {
  ActiveAgentsSnapshot,
  apiPaths,
  BoardEvent,
  ChatActivitySnapshot,
  TaskFeedMessage,
  ProjectEvent,
  SSE_HEARTBEAT_MS,
} from '@modelboard/shared';
import type { z } from 'zod';
import { reconnectDelay } from '../core/backoff.ts';
import type { ConnectActiveAgents } from '../ports/activeAgents.ts';
import type { ConnectChatActivity } from '../ports/chatActivity.ts';
import type { ConnectProjectEvents } from '../ports/projectEvents.ts';
import type { ConnectBoardEvents, ConnectTaskFeed } from '../ports/taskGateway.ts';
import { onWake, type OnWake } from './wake.ts';

/** The parts of the browser's `EventSource` the stream uses. */
export interface EventSourceLike {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: Event) => void): void;
  close(): void;
}

export interface EventSourceStreamOptions {
  readonly createSource?: (url: string) => EventSourceLike;
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  readonly onWake?: OnWake;
  /** The clock the silence check on wake reads; defaults to `Date.now`. */
  readonly now?: () => number;
  /**
   * A connection failed before it opened. `EventSource` hides the HTTP status, so this is where
   * the app can make a request that tells a 401 apart.
   */
  readonly onConnectFailed?: () => void;
}

/** The server sends a heartbeat every `SSE_HEARTBEAT_MS`; this long without any sign of life means a dead stream. */
const SILENCE_MS = 2.5 * SSE_HEARTBEAT_MS;

const defaultSchedule = (fn: () => void, ms: number) => {
  const handle = setTimeout(fn, ms);
  return () => {
    clearTimeout(handle);
  };
};

/**
 * Messages of one SSE url, each parsed with `schema`. The browser's own retry gives up on an
 * HTTP error (401, 503), so every error closes the source and reconnects here with exponential
 * backoff instead. A wake skips the rest of the wait. A phone can drop a stream without any
 * error, so a stream that shows no sign of life (message or heartbeat event) for `SILENCE_MS`
 * is replaced at once, by a watchdog timer or, as phones throttle timers in the background, by
 * the check on wake.
 */
const openEventSource = <T>(
  url: string,
  schema: z.ZodType<T>,
  handlers: { readonly onOpen: () => void; readonly onEvent: (event: T) => void },
  options: EventSourceStreamOptions,
): { close(): void } => {
  const createSource = options.createSource ?? ((url) => new EventSource(url));
  const schedule = options.schedule ?? defaultSchedule;
  let source: EventSourceLike | null = null;
  const now = options.now ?? Date.now;
  let cancelRetry: (() => void) | null = null;
  let cancelWatchdog: (() => void) | null = null;
  let lastSeen = 0;
  // A server on an earlier release sends its heartbeats as comments, which scripts can't see:
  // its streams are watched only once one has sent a heartbeat event.
  let heartbeats = false;
  let failures = 0;
  let closed = false;

  const connect = (): void => {
    cancelRetry = null;
    const next = createSource(url);
    source = next;
    let opened = false;
    const alive = () => {
      lastSeen = now();
      cancelWatchdog?.();
      cancelWatchdog = null;
      if (!heartbeats) return;
      cancelWatchdog = schedule(() => {
        cancelWatchdog = null;
        if (closed || source !== next) return;
        next.close();
        source = null;
        connect();
      }, SILENCE_MS);
    };
    alive();
    next.addEventListener('heartbeat', () => {
      heartbeats = true;
      alive();
    });
    next.onopen = () => {
      alive();
      opened = true;
      failures = 0;
      handlers.onOpen();
    };
    next.onmessage = (message: MessageEvent<string>) => {
      alive();
      let json: unknown;
      try {
        json = JSON.parse(message.data);
      } catch {
        json = undefined;
      }
      const parsed = schema.safeParse(json);
      if (parsed.success) handlers.onEvent(parsed.data);
      else console.warn(`Ignored an unreadable event from ${url}`, parsed.error);
    };
    next.onerror = () => {
      next.close();
      if (source === next) {
        cancelWatchdog?.();
        cancelWatchdog = null;
      }
      if (closed || source !== next) return;
      source = null;
      if (!opened) options.onConnectFailed?.();
      failures += 1;
      cancelRetry = schedule(connect, reconnectDelay(failures));
    };
  };

  const stopListening = (options.onWake ?? onWake)(() => {
    if (cancelRetry) {
      cancelRetry();
      connect();
    } else if (source && heartbeats && now() - lastSeen > SILENCE_MS) {
      cancelWatchdog?.();
      cancelWatchdog = null;
      source.close();
      source = null;
      connect();
    }
  });

  connect();
  return {
    close() {
      closed = true;
      stopListening();
      cancelRetry?.();
      cancelWatchdog?.();
      source?.close();
      source = null;
    },
  };
};

/** Project events over SSE, reconnecting until closed. */
export const createEventSourceStreams =
  (options: EventSourceStreamOptions = {}): ConnectProjectEvents =>
  (projectId, handlers) =>
    openEventSource(
      apiPaths.projectEvents(projectId),
      ProjectEvent,
      { onOpen: handlers.onOpen, onEvent: handlers.onEvent },
      options,
    );

/** Chat activity of every project over SSE; every (re)connect starts with a whole snapshot. */
export const createChatActivityStream =
  (options: EventSourceStreamOptions = {}): ConnectChatActivity =>
  (onSnapshot) =>
    openEventSource(
      apiPaths.chatActivity(),
      ChatActivitySnapshot,
      {
        onOpen: () => undefined,
        onEvent: (snapshot) => {
          onSnapshot(snapshot.chats, snapshot.projects);
        },
      },
      options,
    );

/** The active agents over SSE; every (re)connect starts with the whole list. */
export const createActiveAgentsStream =
  (options: EventSourceStreamOptions = {}): ConnectActiveAgents =>
  (onSnapshot) =>
    openEventSource(
      apiPaths.activeAgents(),
      ActiveAgentsSnapshot,
      {
        onOpen: () => undefined,
        onEvent: ({ agents }) => {
          onSnapshot(agents);
        },
      },
      options,
    );

/** Every project's open tasks over SSE. */
export const createTaskFeedStream =
  (options: EventSourceStreamOptions = {}): ConnectTaskFeed =>
  (handlers) =>
    openEventSource(
      apiPaths.taskFeed(),
      TaskFeedMessage,
      { onOpen: handlers.onOpen, onEvent: handlers.onMessage },
      options,
    );

/** The board's slot changes over SSE. */
export const createBoardEventStream =
  (options: EventSourceStreamOptions = {}): ConnectBoardEvents =>
  (handlers) =>
    openEventSource(
      apiPaths.boardEvents(),
      BoardEvent,
      { onOpen: handlers.onOpen, onEvent: handlers.onMessage },
      options,
    );
