import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';

/**
 * A machine's link to its hub: a WebSocket the machine opens to the hub's `/api/link`, carrying
 * one HTTP/2 connection on which the hub is the client and the machine the server. HTTP/2 gives
 * each passed-through request its own stream with its own flow control, so a slow download or a
 * long event stream never holds up the others, and closing a stream aborts the request.
 */
export const LINK_PATH = '/api/link';

/** Each side's release id, sent with the WebSocket handshake in both directions. */
export const RELEASE_HEADER = 'x-modelboard-release';
/** Each side's release time (`Release.time`), sent with its release id when it has one. */
export const RELEASE_TIME_HEADER = 'x-modelboard-release-time';

/**
 * The runner protocol a machine speaks (`/api/runner`, the outbox, the switch), sent in its
 * hello. A machine without it is on a release from before the move and cannot move.
 */
export const RUNNER_HEADER = 'x-modelboard-runner';
export const RUNNER_PROTOCOL_VERSION = 1;
/** `runner` when the machine runs in runner mode; absent in instance mode. */
export const MODE_HEADER = 'x-modelboard-mode';

/** The release a hub runs, as its machines see it. */
export interface HubRelease {
  id: string;
  /** Seconds since the epoch; null when the hub's release does not carry it. */
  time: number | null;
}

export const parseReleaseTime = (header: string | string[] | undefined): number | null =>
  typeof header === 'string' && /^\d{1,12}$/.test(header) ? Number(header) : null;

/** Carries a pairing code where a code, not a credential, opens a route (the source archive). */
export const PAIRING_CODE_HEADER = 'x-modelboard-pairing-code';

/** A release id as it may appear in a file name or on a command line. */
export const RELEASE_ID = /^[0-9A-Za-z][0-9A-Za-z._-]{0,99}$/;

export const readBearer = (header: string | undefined): string | null =>
  /^Bearer\s+(\S+)\s*$/i.exec(header ?? '')?.[1] ?? null;

/** WebSocket close codes the two sides use to tell each other why a link ends. */
export const LinkClose = {
  /** The machine was disconnected from the hub by its owner: the hub forgets it. */
  disconnected: 4000,
  /** The hub removed the machine: the machine forgets the hub and stops retrying. */
  removed: 4001,
  /** The same machine opened a newer link. */
  replaced: 4002,
} as const;

/** Each side pings this often and drops a link whose previous ping went unanswered. */
export const HEARTBEAT_MS = 20_000;

/** Large enough for any frame the HTTP/2 layer writes. */
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

/** Per-stream and per-connection HTTP/2 receive windows: room for a full link to stay busy. */
export const STREAM_WINDOW_BYTES = 1024 * 1024;
export const CONNECTION_WINDOW_BYTES = 16 * 1024 * 1024;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'http2-settings',
]);

/**
 * The end-to-end headers of a request or response, without `drop` and without HTTP/2 pseudo
 * headers. HTTP/2 refuses connection-specific headers, so these are never passed on.
 */
export const endToEndHeaders = (
  from: IncomingHttpHeaders,
  drop: ReadonlySet<string> = new Set(),
): OutgoingHttpHeaders => {
  const connection = from.connection;
  const listed = new Set(
    (typeof connection === 'string' ? connection : '')
      .split(',')
      .map((h) => h.trim().toLowerCase()),
  );
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(from)) {
    if (
      value !== undefined &&
      !name.startsWith(':') &&
      !HOP_BY_HOP.has(name) &&
      !drop.has(name) &&
      !listed.has(name)
    ) {
      out[name] = value;
    }
  }
  return out;
};

export class InvalidHubUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidHubUrlError';
  }
}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/**
 * A hub's web address as stored: https, or http on loopback, without query, fragment or
 * trailing slash. Throws with a message for the user otherwise.
 */
export const normalizeHubUrl = (input: string): string => {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new InvalidHubUrlError('Hub address is not a web address');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.test(url.hostname))) {
    throw new InvalidHubUrlError(
      'Hub address must start with https:// (http:// only for this computer)',
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new InvalidHubUrlError('Hub address must not contain a user name or password');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};
