import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SemanticUnavailableError } from '../../domain/errors.ts';
import type {
  IndexFilters,
  IndexHits,
  SemanticSearch,
  SemanticSearchRequest,
} from '../../domain/transcript-index.ts';
import { ensureHistoryVenv } from './history-venv.ts';
import { filterSql } from './index-queries.ts';
import { CANDIDATES, rrf } from './rank-fusion.ts';

const memAvailableGb = (): number => {
  try {
    const m = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync('/proc/meminfo', 'utf8'));
    return m ? Number(m[1]) / (1 << 20) : Infinity;
  } catch {
    return Infinity;
  }
};

export interface EmbedHelperOptions {
  /** The index the helper's vector hits are turned into results from. */
  hits: HitSource;
  /** history/embed.py. */
  script: string;
  /** The interpreter that runs `<python> <script> serve`; default the history venv's, built on first use. */
  python?: () => Promise<string>;
  /** Put before the command, e.g. a `systemd-run --scope` with a memory limit. */
  wrapper?: readonly string[];
  env?: NodeJS.ProcessEnv;
  /** A request that takes longer gets keyword results; the helper is left to finish. */
  timeoutMs?: number;
  /** How long a timed-out request may still take before the helper is stopped. */
  lateMs?: number;
  /** The helper starts only with this much memory available, and stops below stopAvailableGb. */
  startAvailableGb?: number;
  stopAvailableGb?: number;
  memCheckMs?: number;
  memAvailableGb?: () => number;
  log?: (message: string) => void;
}

interface Waiting {
  id: number;
  resolve: (msg: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const unavailable = (message: string): SemanticUnavailableError =>
  new SemanticUnavailableError(message);

export { CANDIDATES, rrf };

/** After a failed venv build, requests fail with its error for this long before a retry. */
const BUILD_RETRY_MS = 10 * 60_000;
/** How long a request waits for the interpreter before answering that it is being built. */
const BUILD_WAIT_MS = 1000;

/** What the helper needs from the index: keyword candidates, hit building and ref lookup. */
export interface HitSource {
  ftsCandidates(query: string, filters: IndexFilters, n: number): Promise<number[]>;
  rankedHits(
    query: string,
    ranked: readonly (readonly [number, number])[],
    limit: number,
    perSession: number,
  ): Promise<IndexHits>;
  /** Throws on a bad, unknown or ambiguous ref; chunkId is null when the ref has no chunk number or no such chunk. */
  chunkOfRef(ref: string): Promise<{ sessionId: string; chunkId: number | null }>;
}

const rankOf = (msg: Record<string, unknown>): [number, number][] =>
  (Array.isArray(msg['hits']) ? msg['hits'] : []).flatMap((x: unknown) =>
    Array.isArray(x) && typeof x[0] === 'number' && typeof x[1] === 'number'
      ? [[x[0], x[1]] as [number, number]]
      : [],
  );

/**
 * Meaning-based ranking: `embed.py serve`, a long-lived Python helper that loads the model
 * (1-2 GB) on its first query, ranks chunks by vector; keyword candidates, rank fusion and hits
 * come from the index (HitSource). Started on demand, one request at a time. A request that outlasts
 * timeoutMs fails at once and the helper is left to finish (a first query spends its time loading
 * the model); requests during that wait fail without queueing. The helper exits by itself after
 * MODELBOARD_SEARCH_IDLE seconds without a request, when its stdin closes, or when this process
 * is gone.
 */
export class EmbedHelper implements SemanticSearch {
  readonly #o: Required<Omit<EmbedHelperOptions, 'env'>> & { env: NodeJS.ProcessEnv };
  #child: ChildProcessWithoutNullStreams | null = null;
  #buf = '';
  #seq = 0;
  #tail = '';
  #waiting: Waiting | null = null;
  /** Id of a timed-out request the helper may still answer. */
  #late: number | null = null;
  #chain: Promise<unknown> = Promise.resolve();
  #memTimer: NodeJS.Timeout | null = null;
  #python: Promise<string> | null = null;
  #buildFailed: { at: number; message: string } | null = null;

  constructor(options: EmbedHelperOptions) {
    this.#o = {
      python: () => ensureHistoryVenv({ script: options.script, env: options.env ?? process.env }),
      wrapper: [],
      env: process.env,
      timeoutMs: 20_000,
      lateMs: 180_000,
      startAvailableGb: 4,
      stopAvailableGb: 1.5,
      memCheckMs: 30_000,
      memAvailableGb,
      log: (message) => {
        console.error(message);
      },
      ...options,
    };
    process.once('exit', () => {
      this.#child?.kill('SIGTERM');
    });
  }

  get running(): boolean {
    return this.#child !== null;
  }

  async search(request: SemanticSearchRequest): Promise<IndexHits> {
    const { where, params } = filterSql(request.filters);
    const msg = await this.#request('rank', { query: request.query, where, params, k: CANDIDATES });
    const vec = rankOf(msg);
    const ranked =
      request.mode === 'vec'
        ? vec
        : rrf(
            await this.#o.hits.ftsCandidates(request.query, request.filters, CANDIDATES),
            vec.map(([cid]) => cid),
          );
    return this.#o.hits.rankedHits(request.query, ranked, request.limit, request.perSession);
  }

  async similar(ref: string, filters: IndexFilters, limit: number): Promise<IndexHits> {
    const chunk = await this.#o.hits.chunkOfRef(ref);
    if (chunk.chunkId === null) throw unavailable('ref needs a chunk number');
    const f = filterSql(filters);
    const msg = await this.#request('similar', {
      chunk_id: chunk.chunkId,
      where: `${f.where} AND f.session_id <> ?`,
      params: [...f.params, chunk.sessionId],
      k: CANDIDATES,
    });
    return this.#o.hits.rankedHits('', rankOf(msg), limit, 1);
  }

  stop(): void {
    if (this.#memTimer) clearInterval(this.#memTimer);
    this.#memTimer = null;
    const c = this.#child;
    this.#child = null;
    // The helper also exits when its stdin closes, should a wrapper not forward the signal.
    if (c) {
      c.stdin.end();
      c.kill('SIGTERM');
    }
    this.#fail(unavailable('the search helper stopped'));
  }

  #fail(err: Error): void {
    this.#late = null;
    this.#buf = '';
    const w = this.#waiting;
    if (w) {
      clearTimeout(w.timer);
      this.#waiting = null;
      w.reject(err);
    }
  }

  #onLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    if (this.#late !== null && this.#late === msg['id']) {
      this.#late = null;
      return;
    }
    const w = this.#waiting;
    if (!w || w.id !== msg['id']) return;
    clearTimeout(w.timer);
    this.#waiting = null;
    const error = msg['error'];
    if (error !== undefined && error !== null) {
      w.reject(unavailable(typeof error === 'string' ? error : JSON.stringify(error)));
    } else w.resolve(msg);
  }

  /**
   * The helper's interpreter. Checked on each start, so a venv rebuilt for new dependencies is
   * picked up; while a build runs, requests fail as unavailable instead of waiting minutes.
   */
  async #interpreter(): Promise<string> {
    const failed = this.#buildFailed;
    if (!this.#python && failed && Date.now() - failed.at < BUILD_RETRY_MS) {
      throw unavailable(failed.message);
    }
    if (!this.#python) {
      const p = this.#o.python();
      this.#python = p;
      p.then(
        () => {
          if (this.#python === p) this.#python = null;
        },
        (e: unknown) => {
          if (this.#python !== p) return;
          this.#python = null;
          const message = e instanceof Error ? e.message : String(e);
          this.#buildFailed = { at: Date.now(), message };
          this.#o.log(`search helper: ${message}`);
        },
      );
    }
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<null>((ok) => {
      timer = setTimeout(() => {
        ok(null);
      }, BUILD_WAIT_MS);
    });
    try {
      const python = await Promise.race([this.#python, waited]);
      if (python === null) throw unavailable('the search environment is being built');
      this.#buildFailed = null;
      return python;
    } catch (e) {
      if (e instanceof SemanticUnavailableError) throw e;
      throw unavailable(e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
    }
  }

  #start(python: string): ChildProcessWithoutNullStreams {
    if (this.#child) return this.#child;
    const argv = [...this.#o.wrapper, python, this.#o.script];
    const bin = argv[0] ?? python;
    const c = spawn(bin, [...argv.slice(1), 'serve'], {
      env: { HF_HUB_OFFLINE: '1', ...this.#o.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#child = c;
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d: string) => {
      this.#buf += d;
      for (let i = this.#buf.indexOf('\n'); i >= 0; i = this.#buf.indexOf('\n')) {
        const line = this.#buf.slice(0, i);
        this.#buf = this.#buf.slice(i + 1);
        if (line.trim()) this.#onLine(line);
      }
    });
    c.stderr.on('data', (d: Buffer) => {
      this.#tail = (this.#tail + d.toString()).slice(-2000);
    });
    c.stdin.on('error', () => {
      // the helper is gone; its exit event reports it
    });
    c.on('error', (e: NodeJS.ErrnoException) => {
      if (this.#child !== c) return;
      this.#child = null;
      this.#fail(unavailable(e.code === 'ENOENT' ? `${bin} not found` : e.message));
    });
    c.on('exit', (code) => {
      if (this.#child !== c) return;
      this.#child = null;
      if (this.#memTimer) clearInterval(this.#memTimer);
      this.#memTimer = null;
      const why = this.#tail.trim().split('\n').pop();
      this.#fail(
        unavailable(
          `the search helper exited${code ? ` (${code})` : ''}${why && code ? `: ${why}` : ''}`,
        ),
      );
    });
    this.#memTimer = setInterval(() => {
      if (this.#child && this.#o.memAvailableGb() < this.#o.stopAvailableGb) {
        this.#o.log('search helper stopped: box memory is short');
        this.stop();
      }
    }, this.#o.memCheckMs);
    this.#memTimer.unref();
    return c;
  }

  async #send(op: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.#late !== null) throw unavailable('the search model is still loading');
    const need = this.#child ? this.#o.stopAvailableGb : this.#o.startAvailableGb;
    if (this.#o.memAvailableGb() < need) {
      if (this.#child) this.stop();
      throw unavailable('box memory is short');
    }
    const child = this.#child ?? this.#start(await this.#interpreter());
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#waiting?.id !== id) return;
        this.#waiting = null;
        this.#late = id;
        setTimeout(() => {
          if (this.#late === id) this.stop();
        }, this.#o.lateMs).unref();
        reject(unavailable('the search helper took too long'));
      }, this.#o.timeoutMs);
      this.#waiting = { id, resolve, reject, timer };
      child.stdin.write(`${JSON.stringify({ id, op, ...body })}\n`);
    });
  }

  #request(op: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const run = this.#chain.then(() => this.#send(op, body));
    this.#chain = run.catch(() => undefined);
    return run;
  }
}
