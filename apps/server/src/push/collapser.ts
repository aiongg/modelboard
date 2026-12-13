/**
 * At most one send per key per window. The first call sends at once; later calls in the window
 * replace each other, and the latest goes out when the window ends (which starts a new window).
 */
export class Collapser<T> {
  readonly #windows = new Map<string, { pending: T | undefined; timer: NodeJS.Timeout }>();

  constructor(
    private readonly windowMs: number,
    private readonly send: (key: string, value: T) => void,
  ) {}

  push(key: string, value: T): void {
    const open = this.#windows.get(key);
    if (open) {
      open.pending = value;
      return;
    }
    this.#open(key);
    this.send(key, value);
  }

  #open(key: string): void {
    const timer = setTimeout(() => {
      const window = this.#windows.get(key);
      this.#windows.delete(key);
      if (window?.pending !== undefined) this.push(key, window.pending);
    }, this.windowMs);
    timer.unref();
    this.#windows.set(key, { pending: undefined, timer });
  }

  close(): void {
    for (const { timer } of this.#windows.values()) clearTimeout(timer);
    this.#windows.clear();
  }
}
