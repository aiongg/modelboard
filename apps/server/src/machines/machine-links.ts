import type { IncomingMessage } from 'node:http';
import type { ClientHttp2Session, ClientHttp2Stream, OutgoingHttpHeaders } from 'node:http2';
import { connect } from 'node:http2';
import type { Duplex } from 'node:stream';
import type { Logger } from 'pino';
import { createWebSocketStream, WebSocket, WebSocketServer } from 'ws';
import type { PairedMachine } from './registry.ts';
import type { MachineRegistry } from './registry.ts';
import {
  CONNECTION_WINDOW_BYTES,
  HEARTBEAT_MS,
  LINK_PATH,
  LinkClose,
  MAX_MESSAGE_BYTES,
  MODE_HEADER,
  readBearer,
  RELEASE_HEADER,
  RELEASE_TIME_HEADER,
  RUNNER_HEADER,
  STREAM_WINDOW_BYTES,
} from './link-protocol.ts';
import { parseReleaseTime } from './link-protocol.ts';
import type { HubRelease } from './link-protocol.ts';

/** What a machine said about itself in its hello. */
export interface LinkHello {
  release: string | undefined;
  /** When the commit of its release was made (`Release.time`); null when it did not say. */
  releaseTime: number | null;
  /** The runner protocol it speaks; null on releases from before the move. */
  runner: number | null;
  /** How it runs, as it read its mode file at start. */
  mode: 'instance' | 'runner';
  /** Counts up with every link that comes up, so a caller can tell a new link from the last. */
  seq: number;
}

interface Link extends LinkHello {
  ws: WebSocket;
  session: ClientHttp2Session;
}

const readHello = (req: IncomingMessage): Omit<LinkHello, 'seq'> => {
  const release = req.headers[RELEASE_HEADER]?.slice(0, 100);
  const runner = req.headers[RUNNER_HEADER];
  return {
    release: typeof release === 'string' ? release : undefined,
    releaseTime: parseReleaseTime(req.headers[RELEASE_TIME_HEADER]),
    runner: typeof runner === 'string' && /^\d{1,6}$/.test(runner) ? Number(runner) : null,
    mode: req.headers[MODE_HEADER] === 'runner' ? 'runner' : 'instance',
  };
};

export interface MachineLinksOptions {
  registry: MachineRegistry;
  /** This instance's release, sent to each machine as it connects. */
  release: HubRelease;
  logger: Logger;
  heartbeatMs?: number;
  /** Called when a machine's link is up. */
  onUp?: (machineId: string) => void;
}

const refuse = (socket: Duplex, status: number, reason: string): void => {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};

/**
 * The hub's side of its machines' links. Machines dial in to `/api/link` with their credential;
 * the hub then sends requests to a machine as HTTP/2 streams over that link.
 */
export class MachineLinks {
  readonly registry: MachineRegistry;
  /** This instance's release. */
  readonly hubRelease: HubRelease;
  #links = new Map<string, Link>();
  #wss: WebSocketServer;
  #heartbeat: NodeJS.Timeout;
  /** Links that answered since the last ping. */
  #alive = new WeakSet<WebSocket>();
  #logger: Logger;
  #closed = false;
  #seq = 0;
  readonly #onUp: ((machineId: string) => void) | undefined;

  constructor({
    registry,
    release,
    logger,
    heartbeatMs = HEARTBEAT_MS,
    onUp,
  }: MachineLinksOptions) {
    this.registry = registry;
    this.hubRelease = release;
    this.#onUp = onUp;
    this.#logger = logger;
    this.#wss = new WebSocketServer({
      noServer: true,
      perMessageDeflate: false,
      maxPayload: MAX_MESSAGE_BYTES,
    });
    this.#wss.on('headers', (headers) => {
      headers.push(`${RELEASE_HEADER}: ${release.id}`);
      if (release.time !== null) headers.push(`${RELEASE_TIME_HEADER}: ${release.time}`);
    });
    this.#heartbeat = setInterval(() => {
      for (const { ws } of this.#links.values()) {
        if (!this.#alive.has(ws)) {
          ws.terminate();
          continue;
        }
        this.#alive.delete(ws);
        if (ws.readyState === WebSocket.OPEN) ws.ping();
      }
    }, heartbeatMs);
    this.#heartbeat.unref();
  }

  /**
   * For the http server's `upgrade` event. Only `/api/link` with a paired machine's credential
   * becomes a link; anything else is refused.
   */
  handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => undefined);
    // A hub that is shutting down takes no new links; the machine dials again and reaches the
    // hub that replaces it.
    if (this.#closed) {
      refuse(socket, 503, 'Service Unavailable');
      return;
    }
    const path = (req.url ?? '').split('?')[0];
    if (path !== LINK_PATH || (req.headers.upgrade ?? '').toLowerCase() !== 'websocket') {
      refuse(socket, 404, 'Not Found');
      return;
    }
    const credential = readBearer(req.headers.authorization);
    if (credential === null) {
      refuse(socket, 401, 'Unauthorized');
      return;
    }
    this.registry
      .findByCredential(credential)
      .then((machine) => {
        if (this.#closed) {
          refuse(socket, 503, 'Service Unavailable');
          return;
        }
        if (!machine) {
          refuse(socket, 401, 'Unauthorized');
          return;
        }
        const hello = readHello(req);
        this.#wss.handleUpgrade(req, socket, head, (ws) => {
          this.#attach(machine, ws, hello);
        });
      })
      .catch((err: unknown) => {
        this.#logger.error({ err }, 'machine link upgrade failed');
        refuse(socket, 500, 'Internal Server Error');
      });
  };

  #attach(machine: PairedMachine, ws: WebSocket, hello: Omit<LinkHello, 'seq'>): void {
    const { id } = machine;
    this.#links.get(id)?.ws.close(LinkClose.replaced, 'replaced');
    const duplex = createWebSocketStream(ws);
    duplex.on('error', () => undefined);
    const session = connect('http://machine.link', {
      createConnection: () => duplex,
      settings: { initialWindowSize: STREAM_WINDOW_BYTES, enablePush: false },
    });
    session.on('error', (err) => {
      this.#logger.warn({ machine: id, err: err.message }, 'machine link failed');
    });
    session.on('connect', () => {
      session.setLocalWindowSize(CONNECTION_WINDOW_BYTES);
    });
    // Requests go over the session: a link whose session ended can carry none, so it ends too.
    session.on('close', () => {
      ws.terminate();
    });
    const link: Link = { ws, session, ...hello, seq: ++this.#seq };
    this.#links.set(id, link);
    this.#alive.add(ws);
    ws.on('pong', () => {
      this.#alive.add(ws);
    });
    ws.on('ping', () => {
      this.#alive.add(ws);
    });
    ws.on('close', (code) => {
      if (this.#links.get(id) === link) this.#links.delete(id);
      session.destroy();
      this.#logger.info({ machine: id, code }, 'machine link closed');
      if (code === LinkClose.disconnected) {
        this.registry.remove(id).catch((err: unknown) => {
          this.#logger.error({ err, machine: id }, 'forgetting a disconnected machine failed');
        });
      }
    });
    // The registry may have dropped the machine while the handshake ran.
    this.registry
      .get(id)
      .then((current) => {
        if (!current) ws.close(LinkClose.removed, 'removed');
      })
      .catch(() => undefined);
    this.#logger.info({ machine: id, ...hello }, 'machine link up');
    this.#onUp?.(id);
  }

  isOnline(id: string): boolean {
    return this.#links.has(id);
  }

  /** What the machine said in the hello of its current link; undefined while it is offline. */
  hello(id: string): LinkHello | undefined {
    const link = this.#links.get(id);
    return (
      link && {
        release: link.release,
        releaseTime: link.releaseTime,
        runner: link.runner,
        mode: link.mode,
        seq: link.seq,
      }
    );
  }

  /**
   * A request stream to the machine, or null while its link is down. Throws for headers
   * HTTP/2 refuses.
   */
  request(id: string, headers: OutgoingHttpHeaders): ClientHttp2Stream | null {
    const link = this.#links.get(id);
    if (!link || link.session.closed || link.session.destroyed) return null;
    return link.session.request(headers);
  }

  /** Forgets the machine and tells it so over its link, if that is up. */
  async remove(id: string): Promise<boolean> {
    const removed = await this.registry.remove(id);
    const link = this.#links.get(id);
    if (link) {
      this.#links.delete(id);
      link.ws.close(LinkClose.removed, 'removed');
    }
    return removed;
  }

  close(): void {
    this.#closed = true;
    clearInterval(this.#heartbeat);
    for (const { ws } of this.#links.values()) ws.terminate();
    this.#links.clear();
    this.#wss.close();
  }
}
