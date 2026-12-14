import { isProvisionalSeq } from '@modelboard/shared';
import type { AgentEntry, AgentEntryDraft, EntryId } from '@modelboard/shared';
import { nextProvisionalSeq } from './transcript-merge.ts';

/**
 * How many entries a tail keeps, and confirmed ones it remembers. The file normally confirms
 * entries after every turn; this bounds a tail whose session file never appears.
 */
export const LIVE_TAIL_MAX = 2000;

/**
 * The entries a worker published that the session file may not hold yet, each with the seq it
 * was published with: a provisional one until the file confirms the entry, then its file key.
 * Reads merge this tail in, so a reload mid-turn shows everything already streamed.
 */
export class LiveTail {
  readonly #now: () => number;
  readonly #entries = new Map<string, AgentEntry>();
  /** Final seqs of entries confirmed and dropped, so later updates keep their place. */
  readonly #settled = new Map<string, number>();
  #lastSeq = 0;
  readonly #max: number;
  /** Called once, the first time the tail drops an unconfirmed entry to stay within `max`. */
  #onOverflow: (() => void) | null;

  constructor(
    now: () => number = Date.now,
    options: { max?: number; onOverflow?: () => void } = {},
  ) {
    this.#now = now;
    this.#max = options.max ?? LIVE_TAIL_MAX;
    this.#onOverflow = options.onOverflow ?? null;
  }

  /**
   * Adds the entry, or replaces the one with its id, keeping that one's seq and creation time.
   * An entry confirmed earlier comes back with its final seq (a tool result the file lacks yet).
   * `isNew` is true the first time an id is seen.
   */
  put(draft: AgentEntryDraft): { entry: AgentEntry; isNew: boolean } {
    const known = this.#entries.get(draft.id);
    const settled = this.#settled.get(draft.id);
    let entry: AgentEntry;
    if (known) {
      entry = { ...draft, seq: known.seq, createdAt: known.createdAt };
    } else if (settled !== undefined) {
      entry = { ...draft, seq: settled };
    } else {
      this.#lastSeq = nextProvisionalSeq(this.#lastSeq, this.#now());
      entry = { ...draft, seq: this.#lastSeq };
    }
    this.#entries.set(entry.id, entry);
    if (this.#entries.size > this.#max) {
      // The oldest first: a read finds it in the file if the file has it by now.
      dropOldest(this.#entries, this.#max);
      this.#onOverflow?.();
      this.#onOverflow = null;
    }
    return { entry, isNew: !known && settled === undefined };
  }

  /**
   * Adds or replaces the entry with a new provisional seq, after everything published so far,
   * keeping its creation time: it moves to where it took effect.
   */
  move(draft: AgentEntryDraft): AgentEntry {
    const known = this.#entries.get(draft.id);
    this.#entries.delete(draft.id);
    this.#settled.delete(draft.id);
    this.#lastSeq = nextProvisionalSeq(this.#lastSeq, this.#now());
    const entry = { ...draft, seq: this.#lastSeq, createdAt: known?.createdAt ?? draft.createdAt };
    this.#entries.set(entry.id, entry);
    return entry;
  }

  /** The seq the entry was last published with, if this tail published it. */
  seqOf(id: EntryId): number | undefined {
    return this.#entries.get(id)?.seq ?? this.#settled.get(id);
  }

  /** Sorted by seq. */
  entries(): AgentEntry[] {
    return [...this.#entries.values()].sort((a, b) => a.seq - b.seq);
  }

  /**
   * Moves entries to the final seqs in `keys` (provisional ones are not final) and drops those
   * `confirmed` says the file now holds. Returns the seqs that changed.
   */
  settle(
    keys: ReadonlyMap<string, number>,
    confirmed: (entry: AgentEntry) => boolean,
  ): { id: EntryId; seq: number }[] {
    const changed: { id: EntryId; seq: number }[] = [];
    for (const entry of [...this.#entries.values()]) {
      const seq = keys.get(entry.id);
      if (seq === undefined || isProvisionalSeq(seq)) continue;
      if (seq !== entry.seq) {
        changed.push({ id: entry.id, seq });
        this.#entries.set(entry.id, { ...entry, seq });
      }
      if (confirmed(entry)) {
        this.#entries.delete(entry.id);
        this.#settled.set(entry.id, seq);
      }
    }
    dropOldest(this.#settled, this.#max);
    return changed;
  }
}

/** Removes the earliest added keys until `map` holds at most `max`. */
const dropOldest = (map: Map<string, unknown>, max: number): void => {
  for (const key of map.keys()) {
    if (map.size <= max) return;
    map.delete(key);
  }
};
