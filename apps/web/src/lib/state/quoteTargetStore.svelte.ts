import type { Quote, QuoteSink } from '../core/quotes.ts';

/**
 * Where quotes from the task panel go: the composer of the task's chat, which registers while it
 * shows. `noticed` is set by a quote and cleared when the panel closes or the owner goes to the
 * message.
 */
export class QuoteTargetStore {
  #sink = $state.raw<QuoteSink | null>(null);
  noticed = $state(false);

  /** Whether a composer takes quotes. */
  get available(): boolean {
    return this.#sink !== null;
  }

  /** The quotes in the composer's draft. */
  get count(): number {
    return this.#sink?.count() ?? 0;
  }

  /** Registers the composer; returns what takes it back out. */
  register(sink: QuoteSink): () => void {
    this.#sink = sink;
    return () => {
      if (this.#sink === sink) {
        this.#sink = null;
        this.noticed = false;
      }
    };
  }

  add(quote: Quote): boolean {
    const added = this.#sink?.add(quote) ?? false;
    if (added) this.noticed = true;
    return added;
  }

  focus(): void {
    this.noticed = false;
    this.#sink?.focus();
  }

  dismiss(): void {
    this.noticed = false;
  }
}
