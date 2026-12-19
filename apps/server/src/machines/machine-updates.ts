import { RunnerUpdateStatus, runnerApiPaths } from '@modelboard/shared';
import type { MachineUpdateAttempt } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { MachineLinks } from './machine-links.ts';
import { linkCall } from './move.ts';

/** How long a machine's answer stands before the list asks it again. */
const MAX_AGE_MS = 30_000;
/** How long the list waits for machines' answers before it goes out with what it has. */
const WAIT_MS = 2_000;

interface Entry {
  /** The link it was read over (`LinkHello.seq`). */
  seq: number;
  at: number;
  update: MachineUpdateAttempt | null;
}

/**
 * The update each online machine has started to a release it does not run yet
 * (`/api/runner/update` over its link), as the hub's machine list shows it. Machines of
 * earlier releases have no such route and show none.
 */
export class MachineUpdates {
  readonly #links: MachineLinks;
  readonly #logger: Logger;
  readonly #now: () => number;
  #entries = new Map<string, Entry>();
  #reading = new Map<string, Promise<void>>();

  constructor(links: MachineLinks, logger: Logger, now: () => number = Date.now) {
    this.#links = links;
    this.#logger = logger;
    this.#now = now;
  }

  /** Asks the machines whose answer is older than its link or `MAX_AGE_MS`, waiting at most `WAIT_MS`. */
  async refresh(ids: readonly string[]): Promise<void> {
    const reads = ids.flatMap((id) => {
      const seq = this.#links.hello(id)?.seq;
      if (seq === undefined) return [];
      const entry = this.#entries.get(id);
      if (entry?.seq === seq && this.#now() - entry.at < MAX_AGE_MS) return [];
      return [this.#read(id, seq)];
    });
    if (reads.length === 0) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(reads),
      new Promise((resolve) => {
        timer = setTimeout(resolve, WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
  }

  /** What the machine said over its current link; null while offline or before it answered. */
  get(id: string): MachineUpdateAttempt | null {
    const seq = this.#links.hello(id)?.seq;
    const entry = this.#entries.get(id);
    return seq !== undefined && entry?.seq === seq ? entry.update : null;
  }

  #read(id: string, seq: number): Promise<void> {
    const running = this.#reading.get(id);
    if (running) return running;
    const read = linkCall(this.#links, id, 'GET', runnerApiPaths.update)
      .then(({ status, text }) => {
        const update = status === 200 ? RunnerUpdateStatus.parse(JSON.parse(text)).update : null;
        this.#entries.set(id, { seq, at: this.#now(), update });
      })
      .catch((err: unknown) => {
        this.#logger.warn({ err, machine: id }, "reading a machine's update failed");
      })
      .finally(() => {
        this.#reading.delete(id);
      });
    this.#reading.set(id, read);
    return read;
  }
}
