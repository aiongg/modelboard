import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { EntryId, Timestamp } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { EntryContent } from './agent-runtime.ts';
import { SdkNormalizer } from './normalize.ts';

/** A transcript entry from a session file, at the line that first produced it. */
export interface FileEntry {
  entry: EntryContent;
  /** Byte offset of the line in the file. */
  lineOffset: number;
  /** Index of the entry's block within the line's content. */
  block: number;
  createdAt: Timestamp;
}

/**
 * A prompt line, or the line where a running turn took in a message sent during it (keyed by
 * the message's uuid, as a prompt line is).
 */
export interface FileUserLine {
  uuid: string;
  lineOffset: number;
  /** Per text or image block of the content, in order: its text, or null for an image. */
  blocks: (string | null)[];
  /** The line's content is a plain string rather than an array of blocks. */
  isString: boolean;
  /** The message reached the model during a running turn rather than starting one. */
  midTurn?: boolean;
  createdAt: Timestamp;
}

/** The summary line Claude Code writes when it compacts the conversation. */
export interface FileCompaction {
  uuid: string;
  lineOffset: number;
  createdAt: Timestamp;
}

/** What the transcript merge reads from one session file. Iterables are in file order. */
export interface SessionFileView {
  entries(): Iterable<FileEntry>;
  userLines(): Iterable<FileUserLine>;
  compactions(): Iterable<FileCompaction>;
  entry(id: string): FileEntry | undefined;
  userLine(uuid: string): FileUserLine | undefined;
}

export interface FileUpdate {
  exists: boolean;
  /** The file was replaced or shrank, and was read again from the start. */
  reset: boolean;
  bytesRead: number;
  linesParsed: number;
}

const NEWLINE = 0x0a;
const CHUNK_BYTES = 8 * 1024 * 1024;
const EPOCH = new Date(0).toISOString() as Timestamp;

/**
 * An incremental index of one Claude Code session file (`<session id>.jsonl`, or a
 * subagent's `agent-<id>.jsonl`). Claude Code only appends to these files, so each `update()`
 * reads and parses just the bytes added since the last one; a partial last line waits in a
 * carry buffer until its newline arrives. A different inode or a smaller size means the file
 * was replaced, and it is read again from the start.
 *
 * Updates are serialised: concurrent calls run one after another.
 */
export class SessionFileIndex implements SessionFileView {
  readonly path: string;
  readonly #logger: Pick<Logger, 'warn'> | null;
  #normalizer = SessionFileIndex.#newNormalizer();
  #entries = new Map<string, FileEntry>();
  #userLines = new Map<string, FileUserLine>();
  #compactions: FileCompaction[] = [];
  #lastEntryId: EntryId | null = null;
  #exists = false;
  #ino: number | null = null;
  /** Bytes read so far, including the carry. */
  #readTo = 0;
  #carry: Buffer = Buffer.alloc(0);
  #warnedCorrupt = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(path: string, logger: Pick<Logger, 'warn'> | null = null) {
    this.path = path;
    this.#logger = logger;
  }

  /** Whether the file was there at the last update. */
  get exists(): boolean {
    return this.#exists;
  }

  /** Bytes of the file read so far: what this index's memory use scales with. */
  get size(): number {
    return this.#readTo;
  }

  /**
   * The id of the last item the file added, or null if it has none: an entry id, or the uuid
   * of a prompt or compaction line. Marks written next can anchor after it.
   */
  get lastEntryId(): EntryId | null {
    return this.#lastEntryId;
  }

  update(): Promise<FileUpdate> {
    const run = this.#queue.then(() => this.#update());
    this.#queue = run.catch(() => undefined);
    return run;
  }

  entries(): Iterable<FileEntry> {
    return this.#entries.values();
  }

  userLines(): Iterable<FileUserLine> {
    return this.#userLines.values();
  }

  compactions(): Iterable<FileCompaction> {
    return this.#compactions;
  }

  entry(id: string): FileEntry | undefined {
    return this.#entries.get(id);
  }

  userLine(uuid: string): FileUserLine | undefined {
    return this.#userLines.get(uuid);
  }

  static #newNormalizer(): SdkNormalizer {
    // File lines never produce turn results, the only entries that need a fresh id.
    // The file lines carry no clock for sub-agent start and end: the reader fills them in.
    return new SdkNormalizer(randomUUID, null, () => null);
  }

  async #update(): Promise<FileUpdate> {
    const result: FileUpdate = { exists: false, reset: false, bytesRead: 0, linesParsed: 0 };
    let handle;
    try {
      handle = await open(this.path, 'r');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      if (this.#exists || this.#readTo > 0) {
        this.#reset();
        result.reset = true;
      }
      this.#exists = false;
      return result;
    }
    try {
      const stat = await handle.stat();
      if (this.#ino !== null && (stat.ino !== this.#ino || stat.size < this.#readTo)) {
        this.#reset();
        result.reset = true;
      }
      this.#ino = stat.ino;
      this.#exists = true;
      result.exists = true;
      while (this.#readTo < stat.size) {
        const length = Math.min(CHUNK_BYTES, stat.size - this.#readTo);
        const buffer = Buffer.allocUnsafe(length);
        const { bytesRead } = await handle.read(buffer, 0, length, this.#readTo);
        if (bytesRead === 0) break;
        result.linesParsed += this.#consume(buffer.subarray(0, bytesRead));
        result.bytesRead += bytesRead;
      }
    } finally {
      await handle.close();
    }
    return result;
  }

  #reset(): void {
    this.#normalizer = SessionFileIndex.#newNormalizer();
    this.#entries = new Map();
    this.#userLines = new Map();
    this.#compactions = [];
    this.#lastEntryId = null;
    this.#ino = null;
    this.#readTo = 0;
    this.#carry = Buffer.alloc(0);
  }

  /** Indexes the complete lines in `chunk` (read at `#readTo`); returns how many it parsed. */
  #consume(chunk: Buffer): number {
    const base = this.#readTo - this.#carry.length;
    const data = this.#carry.length > 0 ? Buffer.concat([this.#carry, chunk]) : chunk;
    this.#readTo += chunk.length;
    let parsed = 0;
    let start = 0;
    for (let end = data.indexOf(NEWLINE); end !== -1; end = data.indexOf(NEWLINE, start)) {
      if (end > start && this.#line(data.toString('utf8', start, end), base + start)) parsed++;
      start = end + 1;
    }
    // Copy, so the carry does not keep the whole chunk alive.
    this.#carry = Buffer.from(data.subarray(start));
    return parsed;
  }

  #line(text: string, offset: number): boolean {
    // Only lines with a uuid can hold conversation; skip the rest unparsed.
    if (!text.includes('"uuid"')) return false;
    let line: unknown;
    try {
      line = JSON.parse(text);
    } catch {
      if (!this.#warnedCorrupt) {
        this.#warnedCorrupt = true;
        this.#logger?.warn({ path: this.path, offset }, 'skipping unreadable session file lines');
      }
      return false;
    }
    const outputs = this.#normalizer.pushFileLine(line);
    if (outputs.length === 0) return true;
    const stamp = (line as { timestamp?: unknown }).timestamp;
    const createdAt = typeof stamp === 'string' ? (stamp as Timestamp) : EPOCH;
    for (const out of outputs) {
      switch (out.type) {
        case 'entry': {
          const known = this.#entries.get(out.entry.id);
          if (known) {
            known.entry = out.entry;
          } else {
            this.#entries.set(out.entry.id, {
              entry: out.entry,
              lineOffset: offset,
              block: out.block,
              createdAt,
            });
            this.#lastEntryId = out.entry.id;
          }
          break;
        }
        case 'user_text':
          if (!this.#userLines.has(out.uuid)) {
            this.#userLines.set(out.uuid, {
              uuid: out.uuid,
              lineOffset: offset,
              blocks: out.blocks,
              isString: out.isString,
              midTurn: out.midTurn,
              createdAt,
            });
            this.#lastEntryId = out.uuid as EntryId;
          }
          break;
        case 'compacted':
          this.#compactions.push({ uuid: out.uuid, lineOffset: offset, createdAt });
          this.#lastEntryId = out.uuid as EntryId;
          break;
      }
    }
    return true;
  }
}
