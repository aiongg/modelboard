import { Worker } from 'node:worker_threads';
import { InvalidInputError, NotFoundError, UnavailableError } from '../../domain/errors.ts';
import type {
  IndexChunks,
  IndexConversation,
  IndexConversationRef,
  IndexCwd,
  IndexFilters,
  IndexHits,
  IndexSummary,
  IndexUsageFilters,
  IndexUsageReport,
  TranscriptIndex,
} from '../../domain/transcript-index.ts';
import type { IndexMethod, IndexReply, IndexRequest, IndexResult } from './index-protocol.ts';

/**
 * The worker script: next to this file when run from source, and the server's bundle builds it
 * as `history-index-worker.js` next to its own entry.
 */
const defaultWorkerUrl = (): URL =>
  import.meta.url.endsWith('.ts')
    ? new URL('./index-worker.ts', import.meta.url)
    : new URL('./history-index-worker.js', import.meta.url);

const errorOf = (kind: string, message: string): Error => {
  if (kind === 'unavailable') return new UnavailableError(message);
  if (kind === 'invalid') return new InvalidInputError(message);
  if (kind === 'not_found') return new NotFoundError('conversation', message);
  return new Error(message);
};

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

/**
 * The transcript index (`<dir>/index.db`), read in a worker thread that starts on the first
 * call and restarts after a crash.
 */
export class SqliteTranscriptIndex implements TranscriptIndex {
  readonly #path: string;
  readonly #workerUrl: URL;
  #worker: Worker | null = null;
  #seq = 0;
  readonly #pending = new Map<number, Pending>();

  constructor(path: string, options: { workerUrl?: URL } = {}) {
    this.#path = path;
    this.#workerUrl = options.workerUrl ?? defaultWorkerUrl();
  }

  #start(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(this.#workerUrl, { workerData: { path: this.#path } });
    worker.unref();
    worker.on('message', (reply: IndexReply) => {
      const p = this.#pending.get(reply.id);
      if (!p) return;
      this.#pending.delete(reply.id);
      if ('error' in reply) p.reject(errorOf(reply.error.kind, reply.error.message));
      else p.resolve(reply.value);
    });
    const fail = (err: Error): void => {
      if (this.#worker !== worker) return;
      this.#worker = null;
      for (const p of this.#pending.values()) p.reject(err);
      this.#pending.clear();
    };
    worker.on('error', fail);
    worker.on('exit', (code) => {
      fail(new Error(`the history index worker exited (${code})`));
    });
    this.#worker = worker;
    return worker;
  }

  #call<M extends IndexMethod>(
    method: M,
    ...args: Extract<IndexRequest, { method: M }>['args']
  ): Promise<IndexResult<M>> {
    const worker = this.#start();
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      worker.postMessage({ id, method, args });
    });
  }

  /** Stops the worker; the next call starts another. */
  async close(): Promise<void> {
    const worker = this.#worker;
    this.#worker = null;
    for (const p of this.#pending.values()) p.reject(new Error('the history index was closed'));
    this.#pending.clear();
    await worker?.terminate();
  }

  indexedAt(): Promise<string | null> {
    return this.#call('indexedAt');
  }

  hasEmbeddings(): Promise<boolean> {
    return this.#call('hasEmbeddings');
  }

  keywordSearch(
    query: string,
    filters: IndexFilters,
    options: { limit: number; perSession: number },
  ): Promise<IndexHits> {
    return this.#call('keywordSearch', query, filters, options);
  }

  /** Chunk ids by bm25, chunks with all the terms first (for fusing with a vector ranking). */
  ftsCandidates(query: string, filters: IndexFilters, n: number): Promise<number[]> {
    return this.#call('ftsCandidates', query, filters, n);
  }

  /** Hits for [chunk id, score] pairs, best first, at most perSession per conversation. */
  rankedHits(
    query: string,
    ranked: readonly (readonly [number, number])[],
    limit: number,
    perSession: number,
  ): Promise<IndexHits> {
    return this.#call('rankedHits', query, ranked, limit, perSession);
  }

  chunkOfRef(ref: string): Promise<{ sessionId: string; chunkId: number | null }> {
    return this.#call('chunkOfRef', ref);
  }

  conversationRefs(sessionIds: readonly string[]): Promise<IndexConversationRef[]> {
    return this.#call('conversationRefs', sessionIds);
  }

  mainCwds(): Promise<IndexCwd[]> {
    return this.#call('mainCwds');
  }

  conversations(options: {
    cwds: readonly string[] | null;
    accountUuids: readonly string[] | null;
    before: string | null;
    limit: number;
  }): Promise<{ conversations: IndexSummary[]; next: string | null }> {
    return this.#call('conversations', options);
  }

  conversation(id: string): Promise<IndexConversation> {
    return this.#call('conversation', id);
  }

  chunks(id: string, from: number, limit: number): Promise<IndexChunks> {
    return this.#call('chunks', id, from, limit);
  }

  usage(filters: IndexUsageFilters): Promise<IndexUsageReport> {
    return this.#call('usage', filters);
  }
}
