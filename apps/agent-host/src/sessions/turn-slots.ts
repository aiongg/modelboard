/** Limits how many turns run at once; waiters get a slot in the order they asked. */
export class TurnSlots {
  readonly #max: number;
  #used = 0;
  readonly #waiting: ((granted: boolean) => void)[] = [];

  constructor(max: number) {
    this.#max = max;
  }

  get running(): number {
    return this.#used;
  }

  tryAcquire(): boolean {
    if (this.#used >= this.#max) return false;
    this.#used++;
    return true;
  }

  /**
   * Asks for a slot; `immediate` when one was free. `granted` resolves true once the slot is
   * held, or false after `cancel` withdrew the request.
   */
  acquire(): { immediate: boolean; granted: Promise<boolean>; cancel: () => void } {
    if (this.tryAcquire()) {
      return { immediate: true, granted: Promise.resolve(true), cancel: () => undefined };
    }
    let resolve!: (granted: boolean) => void;
    const granted = new Promise<boolean>((r) => {
      resolve = r;
    });
    this.#waiting.push(resolve);
    return {
      immediate: false,
      granted,
      cancel: () => {
        const index = this.#waiting.indexOf(resolve);
        if (index < 0) return;
        this.#waiting.splice(index, 1);
        resolve(false);
      },
    };
  }

  release(): void {
    const next = this.#waiting.shift();
    if (next) next(true);
    else this.#used = Math.max(0, this.#used - 1);
  }
}
