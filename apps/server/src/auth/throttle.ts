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
