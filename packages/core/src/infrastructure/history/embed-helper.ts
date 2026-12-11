import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SemanticUnavailableError } from '../../domain/errors.ts';
import type {
  IndexFilters,
  IndexHit,
  IndexHits,
  SemanticSearch,
  SemanticSearchRequest,
} from '../../domain/transcript-index.ts';

const memAvailableGb = (): number => {
  try {
    const m = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync('/proc/meminfo', 'utf8'));
    return m ? Number(m[1]) / (1 << 20) : Infinity;
  } catch {
    return Infinity;
  }
};

export interface EmbedHelperOptions {
  /** history/embed.py. */
  script: string;
  /** Runs the script: `<command> run --quiet --script <script> serve`. */
  command?: string;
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

/** A hit as index.py's make_hit writes it. */
const hitOf = (x: unknown): IndexHit | null => {
  if (typeof x !== 'object' || x === null) return null;
  const h = x as Record<string, unknown>;
  const ref = typeof h['ref'] === 'string' ? h['ref'] : null;
  const sessionId = typeof h['session_id'] === 'string' ? h['session_id'] : null;
  if (ref === null || sessionId === null) return null;
  const seq = Number(ref.slice(ref.lastIndexOf(':') + 1));
  return {
    ref,
    sessionId,
    agentId: typeof h['agent_id'] === 'string' ? h['agent_id'] : null,
    agentType: typeof h['agent_type'] === 'string' ? h['agent_type'] : null,
    seq: Number.isInteger(seq) ? seq : 0,
    ts: typeof h['ts'] === 'string' ? h['ts'] : null,
    score: typeof h['score'] === 'number' ? h['score'] : 0,
    snippet: typeof h['snippet'] === 'string' ? h['snippet'] : '',
  };
};

const hitsOf = (msg: Record<string, unknown>): IndexHits => ({
  hits: (Array.isArray(msg['hits']) ? msg['hits'] : []).flatMap((x) => hitOf(x) ?? []),
  note: typeof msg['note'] === 'string' ? msg['note'] : null,
});

const filterFields = (f: IndexFilters) => ({
  main_only: f.mainOnly,
  cwds: f.cwds,
  accounts: f.accountUuids,
});

/**
 * Meaning-based ranking from `embed.py serve`, a long-lived Python helper that loads the model
 * (1-2 GB) on its first query. Started on demand, one request at a time. A request that outlasts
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

  constructor(options: EmbedHelperOptions) {
    this.#o = {
      command: 'uv',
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
    const f = request.filters;
    const msg = await this.#request('search', {
      query: request.query,
      mode: request.mode,
      limit: request.limit,
      per_session: request.perSession,
      since: f.since,
      until: f.until,
      ...filterFields(f),
    });
    return hitsOf(msg);
  }

  async similar(ref: string, filters: IndexFilters, limit: number): Promise<IndexHits> {
    return hitsOf(await this.#request('similar', { ref, limit, ...filterFields(filters) }));
  }

  stop(): void {
    if (this.#memTimer) clearInterval(this.#memTimer);
    this.#memTimer = null;
    const c = this.#child;
    this.#child = null;
    // uv runs the helper as its child and may not forward the signal; the helper also exits
    // when its stdin closes.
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

  #start(): ChildProcessWithoutNullStreams {
    if (this.#child) return this.#child;
    const argv = [
      ...this.#o.wrapper,
      this.#o.command,
      'run',
      '--quiet',
      '--script',
      this.#o.script,
    ];
    const bin = argv[0] ?? this.#o.command;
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

  #send(op: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.#late !== null)
      return Promise.reject(unavailable('the search model is still loading'));
    const need = this.#child ? this.#o.stopAvailableGb : this.#o.startAvailableGb;
    if (this.#o.memAvailableGb() < need) {
      if (this.#child) this.stop();
      return Promise.reject(unavailable('box memory is short'));
    }
    const child = this.#start();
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
