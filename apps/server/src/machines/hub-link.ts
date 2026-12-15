import type { IncomingMessage, RequestListener, Server } from 'node:http';
import { createServer, request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders, ServerHttp2Stream } from 'node:http2';
import { constants as h2, performServerHandshake } from 'node:http2';
import { hostname } from 'node:os';
import type { Socket } from 'node:net';
import { duplexPair } from 'node:stream';
import type { HubLinkState, HubLinkStatus } from '@modelboard/shared';
import type { Logger } from 'pino';
import { createWebSocketStream, WebSocket } from 'ws';
import type { HubLinkRecord } from './hub-link-file.ts';
import {
  pairWithHub,
  HubLinkFileError,
  readHubLinkFile,
  removeHubLinkFile,
  writeHubLinkFile,
} from './hub-link-file.ts';
import {
  endToEndHeaders,
  HEARTBEAT_MS,
  LINK_PATH,
  LinkClose,
  MAX_MESSAGE_BYTES,
  MODE_HEADER,
  normalizeHubUrl,
  parseReleaseTime,
  RELEASE_HEADER,
  RELEASE_TIME_HEADER,
  RUNNER_HEADER,
  RUNNER_PROTOCOL_VERSION,
  STREAM_WINDOW_BYTES,
} from './link-protocol.ts';
import type { HubRelease } from './link-protocol.ts';

/**
 * The requests that came in over this instance's link to its hub. They are made in memory, on
 * connections only the link creates, so no request from the network can pass for one.
 */
export class LinkedRequests {
  #sockets = new WeakSet<object>();

  add(socket: object): void {
    this.#sockets.add(socket);
  }

  has(req: IncomingMessage): boolean {
    return this.#sockets.has(req.socket);
  }
}

export interface HubLinkOptions {
  /** hub-link.json */
  path: string;
  release: string;
  /** Whether this instance runs in runner mode, as read at start; told to the hub in the hello. */
  runner?: boolean;
  linked: LinkedRequests;
  logger: Logger;
  heartbeatMs?: number;
  /** Delay before the first retry, doubling up to `max`. */
  retryMs?: { min: number; max: number };
  /** How often the file is checked for changes made by the `hub` command. */
  pollMs?: number;
  /** Called each time the link comes up, with the release the hub said it runs. */
  onOnline?: (hubRelease: HubRelease | null) => void;
}

const HANDSHAKE_TIMEOUT_MS = 15_000;
/** How long `connect` waits for the new link before it answers. */
const CONNECT_WAIT_MS = 5_000;

const defaultName = (): string => hostname().slice(0, 100) || 'Machine';

/** How this instance names its hub to its agents: the hub's host, as the user typed it. */
const hubDisplayName = (hubUrl: string): string => {
  try {
    return new URL(hubUrl).host.slice(0, 100) || 'Hub';
  } catch {
    return 'Hub';
  }
};

const linkUrl = (hubUrl: string): string => `${hubUrl.replace(/^http/, 'ws')}${LINK_PATH}`;

/**
 * This instance's side of its link to a hub, as a machine. It dials out to the hub, keeps the
 * link up (heartbeat, reconnect with backoff) and serves the hub's requests from `handler`, the
 * same app the browser reaches, marking them in `linked`.
 */
export class HubLink {
  #record: HubLinkRecord | null = null;
  /** The hub that removed this machine, shown until the next pairing. */
  #removedFrom: Omit<HubLinkRecord, 'credential'> | null = null;
  #mtimeMs: number | null = null;
  #state: HubLinkState = 'none';
  #error: string | null = null;
  #hubRelease: HubRelease | null = null;
  #ws: WebSocket | null = null;
  #retry: NodeJS.Timeout | null = null;
  #attempt = 0;
  #poll: NodeJS.Timeout | null = null;
  #local: Server | null = null;
  #waiters: (() => void)[] = [];
  /** The last successful `connect`, so a repeated request answers instead of failing. */
  #lastConnect: { hubUrl: string; code: string; machineId: string } | null = null;
  #closed = false;
  /** Counts switches of hub, so a file read that raced one is dropped. */
  #generation = 0;
  /** Why the last look at the file failed, so each failure is logged once. */
  #fileError: string | null = null;
  readonly #o: Required<HubLinkOptions>;

  constructor(options: HubLinkOptions) {
    this.#o = {
      heartbeatMs: HEARTBEAT_MS,
      retryMs: { min: 1_000, max: 60_000 },
      pollMs: 5_000,
      runner: false,
      onOnline: () => undefined,
      ...options,
    };
  }

  /** Reads hub-link.json and connects when it names a hub. */
  async start(handler: RequestListener): Promise<void> {
    this.#local = createServer(handler);
    await this.#checkFile();
    this.#poll = setInterval(() => {
      this.#checkFile().catch((err: unknown) => {
        this.#o.logger.error({ err }, 'reading the hub link file failed');
      });
    }, this.#o.pollMs);
    this.#poll.unref();
  }

  status(): HubLinkStatus {
    const shown = this.#record ?? (this.#state === 'removed' ? this.#removedFrom : null);
    return {
      state: this.#state,
      hubUrl: shown?.hubUrl ?? null,
      machineId: shown?.machineId ?? null,
      name: shown?.name ?? null,
      hubRelease: this.#hubRelease?.id ?? null,
      error: this.#error,
    };
  }

  /**
   * Pairs with the hub at `url` using `code` and connects, replacing any earlier hub. Throws
   * `PairingError` or a URL error with a message for the user.
   */
  async connect(url: string, code: string, name?: string): Promise<HubLinkStatus> {
    const hubUrl = normalizeHubUrl(url);
    const last = this.#lastConnect;
    if (
      last?.hubUrl === hubUrl &&
      last.code === code &&
      this.#record?.machineId === last.machineId
    ) {
      return this.status();
    }
    const paired = await pairWithHub(hubUrl, code, name ?? defaultName());
    const record: HubLinkRecord = {
      hubUrl: paired.hubUrl,
      machineId: paired.machineId,
      name: name ?? defaultName(),
      credential: paired.credential,
    };
    const mtimeMs = await writeHubLinkFile(this.#o.path, record);
    this.#lastConnect = { hubUrl, code, machineId: record.machineId };
    const settled = new Promise<void>((resolve) => {
      this.#waiters.push(resolve);
      setTimeout(resolve, CONNECT_WAIT_MS).unref();
    });
    this.#use(record, mtimeMs);
    await settled;
    return this.status();
  }

  /** The release of the hub while the link is up. */
  hubRelease(): HubRelease | null {
    return this.#state === 'online' ? this.#hubRelease : null;
  }

  /**
   * What this instance's server needs to call the hub's peer routes: null when not paired.
   * `online` is the link's state, which stands for whether the hub can be reached.
   */
  hub(): (HubLinkRecord & { displayName: string; online: boolean }) | null {
    const record = this.#record;
    if (!record) return null;
    return {
      ...record,
      displayName: hubDisplayName(record.hubUrl),
      online: this.#state === 'online',
    };
  }

  /** Drops the link and forgets the hub; the hub forgets this machine if the link was up. */
  async disconnect(): Promise<void> {
    this.#use(null, null);
    this.#removedFrom = null;
    this.#lastConnect = null;
    await removeHubLinkFile(this.#o.path);
  }

  close(): void {
    this.#closed = true;
    if (this.#poll) clearInterval(this.#poll);
    this.#stop(1001);
  }

  async #checkFile(): Promise<void> {
    const generation = this.#generation;
    let file: Awaited<ReturnType<typeof readHubLinkFile>>;
    try {
      file = await readHubLinkFile(this.#o.path);
    } catch (err) {
      // Keeps the link as it is: the file may be readable again on the next look.
      const reason = err instanceof HubLinkFileError ? err.reason : 'unreadable';
      if (reason !== this.#fileError) {
        this.#o.logger.warn({ reason }, 'cannot read the hub link file; keeping the current link');
      }
      this.#fileError = reason;
      return;
    }
    this.#fileError = null;
    const mtimeMs = file?.mtimeMs ?? null;
    // A connect or disconnect while the file was read knows better than what was read.
    if (this.#closed || generation !== this.#generation || mtimeMs === this.#mtimeMs) return;
    if ((file?.record.credential ?? null) === (this.#record?.credential ?? null)) {
      this.#mtimeMs = mtimeMs;
      return;
    }
    this.#use(file?.record ?? null, mtimeMs);
  }

  /** Switches to `record` (null: no hub); an old link ends telling its hub to forget it. */
  #use(record: HubLinkRecord | null, mtimeMs: number | null): void {
    this.#generation++;
    if (record !== null && record.credential === this.#record?.credential) {
      this.#mtimeMs = mtimeMs;
      return;
    }
    this.#stop(LinkClose.disconnected);
    this.#record = record;
    this.#mtimeMs = mtimeMs;
    this.#attempt = 0;
    this.#hubRelease = null;
    this.#error = null;
    if (record) {
      this.#removedFrom = null;
      this.#dial(record);
    } else {
      this.#state = 'none';
    }
  }

  #stop(code: number): void {
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    const ws = this.#ws;
    this.#ws = null;
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) ws.close(code);
    else ws.terminate();
  }

  #settle(): void {
    for (const resolve of this.#waiters.splice(0)) resolve();
  }

  #dial(record: HubLinkRecord): void {
    this.#state = 'connecting';
    const ws = new WebSocket(linkUrl(record.hubUrl), {
      headers: {
        authorization: `Bearer ${record.credential}`,
        [RELEASE_HEADER]: this.#o.release,
        [RUNNER_HEADER]: String(RUNNER_PROTOCOL_VERSION),
        ...(this.#o.runner === true && { [MODE_HEADER]: 'runner' }),
      },
      perMessageDeflate: false,
      maxPayload: MAX_MESSAGE_BYTES,
      handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      followRedirects: false,
    });
    this.#ws = ws;
    let refused = false;
    let reason: string | null = null;
    ws.on('upgrade', (res) => {
      const release = res.headers[RELEASE_HEADER];
      this.#hubRelease =
        typeof release === 'string'
          ? { id: release, time: parseReleaseTime(res.headers[RELEASE_TIME_HEADER]) }
          : null;
    });
    ws.on('unexpected-response', (_req, res) => {
      refused = res.statusCode === 401;
      reason = `The hub answered ${res.statusCode ?? 'nothing'}`;
      res.resume();
      // Ends the handshake with the usual error and close events.
      ws.terminate();
    });
    ws.on('error', (err) => {
      reason ??= err.message;
    });
    ws.on('open', () => {
      this.#state = 'online';
      this.#error = null;
      this.#attempt = 0;
      this.#o.logger.info({ hub: record.hubUrl }, 'hub link up');
      this.#serve(ws, record);
      this.#settle();
      this.#o.onOnline(this.#hubRelease);
    });
    ws.on('close', (code) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      if (refused || code === LinkClose.removed) {
        this.#forget(record);
      } else {
        this.#error = reason ?? (code === 1006 ? 'The link was lost' : null);
        this.#scheduleRetry(record);
      }
      this.#settle();
    });
  }

  #scheduleRetry(record: HubLinkRecord): void {
    if (this.#closed) return;
    this.#state = 'connecting';
    const { min, max } = this.#o.retryMs;
    const delay = Math.min(max, min * 2 ** this.#attempt) * (0.5 + Math.random() / 2);
    this.#attempt++;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      if (this.#record === record) this.#dial(record);
    }, delay);
    this.#retry.unref();
  }

  #forget(record: HubLinkRecord): void {
    this.#o.logger.warn({ hub: record.hubUrl }, 'the hub removed this machine');
    this.#record = null;
    this.#removedFrom = { hubUrl: record.hubUrl, machineId: record.machineId, name: record.name };
    this.#state = 'removed';
    this.#error = null;
    this.#lastConnect = null;
    removeHubLinkFile(this.#o.path, record.credential)
      .then(() => {
        this.#mtimeMs = null;
      })
      .catch((err: unknown) => {
        this.#o.logger.error({ err }, 'removing the hub link file failed');
      });
  }

  #serve(ws: WebSocket, record: HubLinkRecord): void {
    const duplex = createWebSocketStream(ws);
    duplex.on('error', () => undefined);
    const session = performServerHandshake(duplex as unknown as Socket, {
      settings: { initialWindowSize: STREAM_WINDOW_BYTES, enablePush: false },
    });
    session.on('error', (err) => {
      this.#o.logger.warn({ err: err.message }, 'hub link failed');
    });
    session.on('stream', (stream, headers) => {
      this.#serveStream(stream, headers);
    });
    // A closing link says why in its close event; an open one must not outlive its session.
    session.on('close', () => {
      if (ws.readyState === WebSocket.OPEN) this.#drop(ws, record, 'The hub link ended');
    });
    // The hub opens its HTTP/2 session as soon as it takes the link. A peer that never does is
    // not serving this link, however well it answers pings.
    const opened = setTimeout(() => {
      this.#drop(ws, record, 'The hub did not start the link');
    }, HANDSHAKE_TIMEOUT_MS);
    opened.unref();
    session.once('remoteSettings', () => {
      clearTimeout(opened);
    });

    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) {
        this.#drop(ws, record, 'The hub stopped answering');
        return;
      }
      alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, this.#o.heartbeatMs);
    heartbeat.unref();
    const answered = (): void => {
      alive = true;
    };
    ws.on('pong', answered);
    ws.on('ping', answered);
    ws.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(opened);
      session.destroy();
    });
  }

  /**
   * Ends a link that stopped working and dials again at once, without waiting for its close
   * event: a socket that is half open may take minutes to report closing.
   */
  #drop(ws: WebSocket, record: HubLinkRecord, reason: string): void {
    ws.terminate();
    if (this.#ws !== ws) return;
    this.#ws = null;
    this.#o.logger.warn({ hub: record.hubUrl, reason }, 'hub link dropped');
    this.#error = reason;
    this.#scheduleRetry(record);
  }

  /** One request from the hub, made to the local app on a connection marked as linked. */
  #serveStream(stream: ServerHttp2Stream, headers: IncomingHttpHeaders): void {
    stream.on('error', () => undefined);
    const method = headers[':method'];
    const path = headers[':path'];
    const local = this.#local;
    if (
      !local ||
      typeof method !== 'string' ||
      typeof path !== 'string' ||
      !path.startsWith('/api/')
    ) {
      stream.respond({ ':status': 404 }, { endStream: true });
      return;
    }
    const [client, server] = duplexPair();
    this.#o.linked.add(server);
    local.emit('connection', server);
    // createConnection keeps the request in memory; with no agent Node uses it for the socket.
    const req = httpRequest({
      host: 'link.invalid',
      method,
      path,
      headers: { ...endToEndHeaders(headers), host: 'link' },
      createConnection: () => client,
    });
    const fail = (): void => {
      if (stream.destroyed) return;
      if (stream.headersSent) stream.close(h2.NGHTTP2_INTERNAL_ERROR);
      else stream.respond({ ':status': 502 }, { endStream: true });
    };
    req.on('response', (res) => {
      if (stream.destroyed) {
        res.destroy();
        return;
      }
      const status = res.statusCode ?? 502;
      const bodyless = method === 'HEAD' || status === 204 || status === 304;
      stream.respond(
        { ':status': status, ...endToEndHeaders(res.headers) },
        { endStream: bodyless },
      );
      if (bodyless) {
        res.resume();
        return;
      }
      res.pipe(stream);
      res.on('close', () => {
        if (!res.complete) fail();
      });
    });
    req.on('error', fail);
    stream.on('close', () => {
      req.destroy();
      client.destroy();
      server.destroy();
    });
    stream.pipe(req);
  }
}
