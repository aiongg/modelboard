import { isIPv6 } from 'node:net';
import { ApiHttpError } from '../http/errors.ts';

const FREE_FAILURES = 3;
const MAX_LOCK_MS = 60_000;

/**
 * Slows guessing process-wide: after a few failures every attempt waits, twice as long after
 * each further failure, up to a minute. A success resets it.
 */
export class FailureThrottle {
  #failures = 0;
  #lockedUntil = 0;

  constructor(private readonly now: () => number) {}

  check(): void {
    const wait = this.#lockedUntil - this.now();
    if (wait > 0) {
      throw new ApiHttpError(
        'too_many_attempts',
        `Too many attempts; wait ${Math.ceil(wait / 1000)} s`,
      );
    }
  }

  fail(): void {
    this.#failures++;
    if (this.#failures >= FREE_FAILURES) {
      this.#lockedUntil =
        this.now() + Math.min(MAX_LOCK_MS, 250 * 2 ** (this.#failures - FREE_FAILURES));
    }
  }

  succeed(): void {
    this.#failures = 0;
    this.#lockedUntil = 0;
  }
}

const MAX_ADDRESSES = 10_000;
/** An address's failures are forgotten this long after its last one. */
const FORGET_MS = 60 * 60_000;
const BACKSTOP_WINDOW_MS = 60_000;
const BACKSTOP_FAILURES = 30;

/**
 * The client an attempt is counted against: its address, or an IPv6 address's /64, which one
 * client usually holds whole.
 */
export const throttleKey = (address: string | undefined): string => {
  if (address === undefined) return '';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1] !== undefined) return mapped[1];
  if (!isIPv6(address)) return address;
  const [head = '', tail] = address.toLowerCase().split('::');
  const before = head === '' ? [] : head.split(':');
  const after = tail === undefined || tail === '' ? [] : tail.split(':');
  const groups =
    tail === undefined
      ? before
      : [
          ...before,
          ...Array<string>(Math.max(0, 8 - before.length - after.length)).fill('0'),
          ...after,
        ];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
};

/**
 * Slows guessing per client address, as `FailureThrottle` does process-wide, so one client's
 * failures never lock out another. A mild backstop over all clients takes the rest: after
 * `BACKSTOP_FAILURES` failures within a minute, attempts wait for the minute to end.
 */
export class AddressThrottle {
  readonly #clients = new Map<string, { failures: number; lockedUntil: number; lastAt: number }>();
  #windowStart = 0;
  #windowFailures = 0;

  constructor(private readonly now: () => number) {}

  check(address: string | undefined): void {
    const now = this.now();
    let until = 0;
    if (now < this.#windowStart + BACKSTOP_WINDOW_MS && this.#windowFailures >= BACKSTOP_FAILURES) {
      until = this.#windowStart + BACKSTOP_WINDOW_MS;
    }
    const client = this.#client(throttleKey(address), now);
    if (client) until = Math.max(until, client.lockedUntil);
    if (until > now) {
      throw new ApiHttpError(
        'too_many_attempts',
        `Too many attempts; wait ${Math.ceil((until - now) / 1000)} s`,
      );
    }
  }

  fail(address: string | undefined): void {
    const now = this.now();
    if (now >= this.#windowStart + BACKSTOP_WINDOW_MS) {
      this.#windowStart = now;
      this.#windowFailures = 0;
    }
    this.#windowFailures++;
    const key = throttleKey(address);
    const failures = (this.#client(key, now)?.failures ?? 0) + 1;
    const lockedUntil =
      failures >= FREE_FAILURES
        ? now + Math.min(MAX_LOCK_MS, 250 * 2 ** (failures - FREE_FAILURES))
        : 0;
    // Re-inserted, so the map runs from the longest-idle client to the latest.
    this.#clients.delete(key);
    this.#clients.set(key, { failures, lockedUntil, lastAt: now });
    if (this.#clients.size > MAX_ADDRESSES) {
      const oldest = this.#clients.keys().next().value;
      if (oldest !== undefined) this.#clients.delete(oldest);
    }
  }

  succeed(address: string | undefined): void {
    this.#clients.delete(throttleKey(address));
  }

  #client(key: string, now: number) {
    const client = this.#clients.get(key);
    if (client && now - client.lastAt > FORGET_MS) {
      this.#clients.delete(key);
      return undefined;
    }
    return client;
  }
}
