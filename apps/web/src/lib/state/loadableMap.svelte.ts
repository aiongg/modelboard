import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { NOT_LOADED, overflowKeys, type Loadable } from '../core/loadable.ts';
import { errorMessage } from '../ports/errors.ts';

/**
 * Reads kept per key as a `Loadable`, with at most one request per key at a time. Beyond `max`
 * entries the oldest answers are dropped; readers ask again for what they still show.
 */
export class LoadableMap<T> {
  readonly #entries = new SvelteMap<string, Loadable<T>>();
  /** The request running per key; an answer counts only while its request is still this one. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- request bookkeeping, not state
  readonly #inFlight = new Map<string, object>();
  readonly #max: number;

  constructor(max = Infinity) {
    this.#max = max;
  }

  get(key: string): Loadable<T> {
    return this.#entries.get(key) ?? NOT_LOADED;
  }

  busy(key: string): boolean {
    return this.#inFlight.has(key);
  }

  /**
   * Runs `request` for `key` unless one runs already; the old answer stays until the new one is
   * here, and when it fails. Resolves once done, never rejects.
   */
  load(key: string, request: () => Promise<T>): Promise<void> {
    // Callers run this inside effects: reading state here must not make them depend on it.
    return untrack(() => {
      if (this.#inFlight.has(key)) return Promise.resolve();
      const ticket = {};
      this.#inFlight.set(key, ticket);
      this.#set(key, { ...this.get(key), loading: true });
      return this.#run(key, ticket, request);
    });
  }

  /** Drops the key's answer; a request still running for it is ignored when it ends. */
  delete(key: string): void {
    this.#inFlight.delete(key);
    this.#entries.delete(key);
  }

  async #run(key: string, ticket: object, request: () => Promise<T>): Promise<void> {
    let next: Loadable<T>;
    try {
      next = { data: await request(), loading: false, error: null };
    } catch (error) {
      next = { data: this.get(key).data, loading: false, error: errorMessage(error) };
    }
    if (this.#inFlight.get(key) !== ticket) return;
    this.#inFlight.delete(key);
    this.#set(key, next);
  }

  #set(key: string, value: Loadable<T>): void {
    // Last set last, so the oldest answers go first.
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size <= this.#max) return;
    const drop = overflowKeys(this.#entries.keys(), this.#max, (k) => this.#inFlight.has(k));
    for (const old of drop) this.#entries.delete(old);
  }
}
