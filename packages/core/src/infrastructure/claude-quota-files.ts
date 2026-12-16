import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, open, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { toTimestamp } from '@modelboard/shared';
import type { AccountQuota, QuotaReading, QuotaWindow } from '@modelboard/shared';
import { z } from 'zod';
import type { AccountDir, QuotaSource } from '../domain/ports.ts';
import { ClaudeAccountUuids } from './claude-account-uuids.ts';

const Limit = z.object({ used_percentage: z.number(), resets_at: z.number() });
type Limit = z.infer<typeof Limit>;

/** `<account>.json` as the status line and `claude-quota refresh` write it. */
const Reading = z.object({
  config_dir: z.string().min(1),
  written_at: z.number(),
  rate_limits: z
    .object({ five_hour: Limit.nullish(), seven_day: Limit.nullish() })
    .nullish()
    .transform((r) => r ?? {}),
});
export type QuotaFile = z.infer<typeof Reading>;

/** A line of `<account>.history.jsonl`; times in epoch seconds. */
const HistoryPoint = z.object({
  t: z.number(),
  h5: z.number().nullish(),
  h5r: z.number().nullish(),
  d7: z.number().nullish(),
  d7r: z.number().nullish(),
});
export type HistoryPoint = z.infer<typeof HistoryPoint>;

export const parseQuotaReading = (text: string): QuotaFile | null => {
  try {
    const parsed = Reading.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

const parsePoint = (line: string): HistoryPoint | null => {
  try {
    const parsed = HistoryPoint.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/** History lines, skipping any that don't parse. */
export const parseHistory = (text: string): HistoryPoint[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map(parsePoint)
    .filter((p) => p !== null);

/** How far back each window's burn rate looks, and the shortest span it is computed over. */
const WINDOWS = {
  h5: { lookbackS: 30 * 60, minSpanS: 10 * 60 },
  d7: { lookbackS: 24 * 3600, minSpanS: 3 * 3600 },
} as const;

/** History points of the same window: a reset time within 10 min of the reading's. */
const SAME_WINDOW_S = 600;

const time = (epochS: number) => toTimestamp(new Date(epochS * 1000));

/**
 * One limit from a reading, with its burn rate: the change since the last point at least the
 * lookback before the reading (else the window's first point), when that is at least the minimum
 * span ago. Null when the reading has no such window.
 */
export const quotaWindow = (
  limit: Limit | null | undefined,
  writtenAt: number,
  history: readonly HistoryPoint[],
  key: 'h5' | 'd7',
): QuotaWindow | null => {
  if (!limit) return null;
  const { lookbackS, minSpanS } = WINDOWS[key];
  const used = limit.used_percentage;
  const points = history.flatMap((p) => {
    const v = p[key];
    const r = key === 'h5' ? p.h5r : p.d7r;
    return v != null && r != null && Math.abs(r - limit.resets_at) < SAME_WINDOW_S
      ? [{ t: p.t, v }]
      : [];
  });
  const base = points.findLast((p) => p.t <= writtenAt - lookbackS) ?? points[0];
  const span = base === undefined ? 0 : writtenAt - base.t;
  const rate = base !== undefined && span >= minSpanS ? (used - base.v) / (span / 3600) : null;
  return {
    usedPercent: used,
    resetsAt: time(limit.resets_at),
    burnPerHour: rate,
    burnMinutes: rate === null ? null : Math.round(span / 60),
    runsOutAt: rate !== null && rate > 0 ? time(writtenAt + ((100 - used) / rate) * 3600) : null,
  };
};

/** How long `refresh` waits past the command's timeout before it gives up on it. */
const REFRESH_GRACE_MS = 2_000;

const CHUNK_BYTES = 64 * 1024;
const MAX_TAIL_BYTES = 4 * 1024 * 1024;

const firstLineFrom = (text: string, start: number): string =>
  text.slice(start).split('\n', 1)[0] ?? '';

/**
 * The end of a history file, back to the first point at or before `since` (epoch s). History
 * files only grow, so this reads backwards in chunks rather than the whole file.
 */
export const readHistoryTail = async (path: string, since: number): Promise<HistoryPoint[]> => {
  const handle = await open(path, 'r').catch(() => null);
  if (handle === null) return [];
  try {
    const { size } = await handle.stat();
    const chunks: Buffer[] = [];
    let pos = size;
    let text = '';
    while (pos > 0 && size - pos < MAX_TAIL_BYTES) {
      const length = Math.min(CHUNK_BYTES, pos);
      pos -= length;
      const chunk = Buffer.alloc(length);
      await handle.read(chunk, 0, length, pos);
      chunks.unshift(chunk);
      text = Buffer.concat(chunks).toString('utf8');
      const first = parsePoint(firstLineFrom(text, pos === 0 ? 0 : text.indexOf('\n') + 1));
      if (first !== null && first.t <= since) break;
    }
    // Before the start of the file, the first line read may be cut.
    return parseHistory(pos === 0 ? text : text.slice(text.indexOf('\n') + 1));
  } finally {
    await handle.close();
  }
};

export interface ClaudeQuotaFilesOptions {
  /** Run without a shell, with `refreshArgs`, to write newer readings; null: never. */
  refreshCommand?: string | null;
  refreshArgs?: readonly string[];
  /** A reading this old (or none) makes a read start a refresh. */
  staleAfterMs?: number;
  /** Refreshes start at most this often. */
  refreshIntervalMs?: number;
  refreshTimeoutMs?: number;
  now?: () => number;
}

const normalDir = (dir: string): string => resolve(dir);

/**
 * Plan usage from the files an outside tool keeps in one folder: `<name>.json` with the latest
 * reading and `<name>.history.jsonl` with every change. Files are matched to accounts by the
 * config dir inside them, not by file name. Old readings start the refresh command in the
 * background, one run at a time.
 */
export class ClaudeQuotaFiles implements QuotaSource {
  readonly #dir: string;
  readonly #command: string | null;
  readonly #args: readonly string[];
  readonly #staleAfterMs: number;
  readonly #intervalMs: number;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  /** The refresh command's run under way. */
  #run: Promise<void> | null = null;
  #lastStart = -Infinity;
  readonly #uuids: ClaudeAccountUuids;

  constructor(dir: string, options: ClaudeQuotaFilesOptions = {}) {
    this.#dir = dir;
    this.#command = options.refreshCommand ?? null;
    this.#args = options.refreshArgs ?? ['refresh'];
    this.#staleAfterMs = options.staleAfterMs ?? 2 * 60_000;
    this.#intervalMs = options.refreshIntervalMs ?? 3 * 60_000;
    this.#timeoutMs = options.refreshTimeoutMs ?? 60_000;
    this.#now = options.now ?? Date.now;
    this.#uuids = new ClaudeAccountUuids({ now: this.#now });
  }

  async read(
    accounts: readonly AccountDir[],
  ): Promise<{ quota: AccountQuota[]; refreshing: boolean }> {
    const readings = await this.#readings();
    const quota = await Promise.all(
      accounts.map(async ({ name, identity, configDir }): Promise<AccountQuota> => {
        const match = configDir === null ? undefined : readings.get(normalDir(configDir));
        return {
          account: name,
          accountUuid: configDir === null ? null : await this.#uuids.uuidOf(configDir),
          identity,
          reading: match === undefined ? null : await this.#reading(match.reading, match.file),
        };
      }),
    );
    // An account without a login has no UUID and gets no reading, so it doesn't count.
    const stale = quota.some((q) =>
      q.reading === null
        ? q.accountUuid !== null
        : this.#now() - Date.parse(q.reading.readAt) >= this.#staleAfterMs,
    );
    const refreshing = await this.#refreshIf(stale);
    return { quota, refreshing };
  }

  async #reading(file: QuotaFile, name: string): Promise<QuotaReading> {
    const writtenAt = file.written_at;
    const history = await readHistoryTail(
      join(this.#dir, `${name}.history.jsonl`),
      writtenAt - WINDOWS.d7.lookbackS,
    );
    return {
      readAt: time(writtenAt),
      fiveHour: quotaWindow(file.rate_limits.five_hour, writtenAt, history, 'h5'),
      weekly: quotaWindow(file.rate_limits.seven_day, writtenAt, history, 'd7'),
    };
  }

  /** The latest reading per config dir, with the file name it was read from (no extension). */
  async #readings(): Promise<Map<string, { reading: QuotaFile; file: string }>> {
    const names = await readdir(this.#dir).catch(() => [] as string[]);
    const found = new Map<string, { reading: QuotaFile; file: string }>();
    await Promise.all(
      names
        .filter((n) => n.endsWith('.json') && !n.startsWith('.'))
        .map(async (n) => {
          const text = await readFile(join(this.#dir, n), 'utf8').catch(() => '');
          const reading = parseQuotaReading(text);
          if (reading === null) return;
          const key = normalDir(reading.config_dir);
          const other = found.get(key);
          if (other === undefined || other.reading.written_at < reading.written_at) {
            found.set(key, { reading, file: n.slice(0, -'.json'.length) });
          }
        }),
    );
    return found;
  }

  /**
   * Runs the refresh command now, or joins the run under way; resolves when it exits, or shortly
   * after its timeout (a process it started may keep its output open past the kill).
   */
  async refresh(): Promise<void> {
    if (this.#run === null && !(await this.#runnable())) return;
    await Promise.race([
      this.#start(),
      delay(this.#timeoutMs + REFRESH_GRACE_MS, undefined, { ref: false }),
    ]);
  }

  async #refreshIf(stale: boolean): Promise<boolean> {
    if (this.#run !== null) return true;
    if (!stale || this.#now() - this.#lastStart < this.#intervalMs) return false;
    this.#lastStart = this.#now();
    if (!(await this.#runnable())) return false;
    void this.#start();
    return true;
  }

  async #runnable(): Promise<boolean> {
    const command = this.#command;
    if (command === null) return false;
    // A bare name is looked up on PATH when it runs.
    return (
      !command.includes('/') ||
      access(command, constants.X_OK).then(
        () => true,
        () => false,
      )
    );
  }

  #start(): Promise<void> {
    const command = this.#command;
    if (command === null) return Promise.resolve();
    if (this.#run === null) {
      this.#lastStart = this.#now();
      this.#run = new Promise<void>((resolve) => {
        execFile(command, [...this.#args], { timeout: this.#timeoutMs }, () => {
          resolve();
        });
      }).finally(() => {
        this.#run = null;
      });
    }
    return this.#run;
  }
}

/** For processes and tests without readings. */
export const NO_QUOTA: QuotaSource = {
  read: () => Promise.resolve({ quota: [], refreshing: false }),
  refresh: () => Promise.resolve(),
};
