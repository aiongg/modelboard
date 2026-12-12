import type { ChatActivitySnapshot, WorkspaceEvent } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { RealtimeHub } from './realtime-hub.ts';

/** How long after a change the feed reads again, so a burst of events costs one query. */
export const CHAT_ACTIVITY_DELAY_MS = 1_000;

/** A failed read is tried again after this many delays, while anyone listens. */
const RETRY_DELAYS = 5;

interface Subscriber {
  send: (snapshot: ChatActivitySnapshot) => void;
  end: () => void;
  /** JSON of the last snapshot sent, so unchanged reads send nothing. */
  sent: string | null;
}

/** What a snapshot holds, read from the use cases. */
export const loadChatActivitySnapshot =
  (useCases: {
    agents: { listChatActivity: () => Promise<ChatActivitySnapshot['chats']> };
    workspaces: { listWorkspaces: () => Promise<ChatActivitySnapshot['workspaces']> };
  }) =>
  async (): Promise<ChatActivitySnapshot> => {
    const [chats, workspaces] = await Promise.all([
      useCases.agents.listChatActivity(),
      useCases.workspaces.listWorkspaces(),
    ]);
    return { chats, workspaces };
  };

/** Events that can change a chat's status, turns, title, whether it has a window, or the tabs. */
const touchesActivity = (event: WorkspaceEvent): boolean =>
  event.type === 'agent.upserted' ||
  event.type === 'workspace.upserted' ||
  event.type === 'board.item_deleted' ||
  (event.type === 'board.item_upserted' && event.item.kind === 'agent');

/**
 * Chat activity across every workspace, for the navigation. Each subscriber gets the whole
 * snapshot on connect and again whenever it changed. Reads run one at a time and only while
 * someone listens; a change during a read reads again after it, so the last one sent is current,
 * and a failed read is retried.
 */
export class ChatActivityFeed {
  readonly #hub: RealtimeHub;
  readonly #load: () => Promise<ChatActivitySnapshot>;
  readonly #logger: Logger;
  readonly #delayMs: number;
  readonly #subscribers = new Set<Subscriber>();
  #unwatch: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #reading = false;
  #readAgain = false;

  constructor(
    hub: RealtimeHub,
    load: () => Promise<ChatActivitySnapshot>,
    logger: Logger,
    delayMs: number = CHAT_ACTIVITY_DELAY_MS,
  ) {
    this.#hub = hub;
    this.#load = load;
    this.#logger = logger;
    this.#delayMs = delayMs;
  }

  subscribe(send: Subscriber['send'], end: () => void): () => void {
    const subscriber: Subscriber = { send, end, sent: null };
    this.#subscribers.add(subscriber);
    this.#unwatch ??= this.#hub.watchAll(
      (_workspaceId, event) => {
        if (touchesActivity(event)) this.#schedule(this.#delayMs);
      },
      () => {
        // The hub closes on shutdown and when the agent host resyncs: end every stream, so
        // browsers reconnect and read afresh.
        for (const s of [...this.#subscribers]) s.end();
      },
    );
    this.#schedule(0);
    return () => {
      this.#subscribers.delete(subscriber);
      if (this.#subscribers.size > 0) return;
      this.#unwatch?.();
      this.#unwatch = null;
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
      if (this.#retryTimer) clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    };
  }

  #schedule(delayMs: number): void {
    if (this.#reading) {
      this.#readAgain = true;
      return;
    }
    if (this.#timer) {
      if (delayMs > 0) return;
      clearTimeout(this.#timer);
    }
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#read();
    }, delayMs);
  }

  async #read(): Promise<void> {
    if (this.#subscribers.size === 0) return;
    this.#reading = true;
    try {
      const snapshot = await this.#load();
      const json = JSON.stringify(snapshot);
      for (const s of this.#subscribers) {
        if (s.sent === json) continue;
        s.sent = json;
        s.send(snapshot);
      }
    } catch (err) {
      this.#logger.error({ err }, 'reading chat activity failed');
      this.#retryTimer ??= setTimeout(() => {
        this.#retryTimer = null;
        this.#schedule(0);
      }, this.#delayMs * RETRY_DELAYS);
    } finally {
      this.#reading = false;
      if (this.#readAgain) {
        this.#readAgain = false;
        this.#schedule(this.#delayMs);
      }
    }
  }
}
