import type { IncomingMessage } from 'node:http';
import { OutboxOpWire } from '@modelboard/shared';
import type { InternalMachine } from '@modelboard/shared';
import type { ApplyOptions, UseCases } from '@modelboard/core';
import type { Logger } from 'pino';
import type { InternalApi } from './internal-api.ts';

export interface MachineOutboxReaderOptions {
  api: InternalApi;
  outbox: UseCases['machineOutbox'];
  logger: Logger;
  /** How often machines are listed to start and stop readers. */
  refreshMs?: number;
  /** How long a machine whose ops this release cannot apply waits before the next try. */
  blockedMs?: number;
  /** Passed to every apply. */
  apply?: ApplyOptions;
  /**
   * A runner-mode machine's link came up (or was up when this host started): adopt its workers.
   * Not awaited; a failure is logged.
   */
  onOnline?: (machineId: string) => Promise<void>;
}

const ndjson = async function* (res: IncomingMessage): AsyncGenerator<string[]> {
  let rest = '';
  for await (const chunk of res) {
    rest += (chunk as Buffer).toString('utf8');
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    const full = lines.filter((line) => line !== '');
    if (full.length > 0) yield full;
  }
};

/**
 * For each runner-mode machine whose link is up, keeps its outbox tail open, applies each batch
 * to this database and acks it. A drop or a restart ends the tail; the next one starts at the
 * cursor in the database.
 */
export class MachineOutboxReader {
  readonly #o: MachineOutboxReaderOptions & { refreshMs: number; blockedMs: number };
  readonly #online = new Set<string>();
  readonly #readers = new Map<string, AbortController>();
  readonly #running = new Set<Promise<void>>();
  readonly #blockedUntil = new Map<string, number>();
  #timer: NodeJS.Timeout | null = null;
  #closed = false;
  #listing = false;

  constructor(options: MachineOutboxReaderOptions) {
    this.#o = { refreshMs: 1_000, blockedMs: 30_000, ...options };
  }

  start(): void {
    this.#timer = setInterval(() => {
      void this.#refresh();
    }, this.#o.refreshMs);
    this.#timer.unref();
    void this.#refresh();
  }

  /** Stops the readers and waits for the batch each is applying. */
  async close(): Promise<void> {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    for (const controller of this.#readers.values()) controller.abort();
    await Promise.all(this.#running);
  }

  async #refresh(): Promise<void> {
    if (this.#listing || this.#closed) return;
    this.#listing = true;
    try {
      const machines = await this.#o.api.machines();
      const wanted = new Set(
        machines.filter((m: InternalMachine) => m.mode === 'runner' && m.online).map((m) => m.id),
      );
      for (const id of this.#online) if (!wanted.has(id)) this.#online.delete(id);
      for (const id of wanted) {
        if (this.#online.has(id)) continue;
        this.#online.add(id);
        this.#o.onOnline?.(id).catch((err: unknown) => {
          this.#online.delete(id);
          this.#o.logger.warn({ machineId: id, err }, 'adopting the machine’s workers failed');
        });
      }
      for (const [id, controller] of this.#readers) {
        if (!wanted.has(id)) controller.abort();
      }
      for (const id of wanted) {
        if (this.#readers.has(id) || (this.#blockedUntil.get(id) ?? 0) > Date.now()) continue;
        const controller = new AbortController();
        this.#readers.set(id, controller);
        const running = this.#read(id, controller.signal).finally(() => {
          if (this.#readers.get(id) === controller) this.#readers.delete(id);
          this.#running.delete(running);
        });
        this.#running.add(running);
      }
    } catch (err) {
      // The server may be restarting.
      this.#o.logger.debug({ err }, 'listing machines failed');
    } finally {
      this.#listing = false;
    }
  }

  async #read(machineId: string, signal: AbortSignal): Promise<void> {
    const { api, outbox, logger } = this.#o;
    try {
      const after = await outbox.appliedSeq(machineId);
      const res = await api.open(machineId, `/runner/outbox?after=${String(after)}`, signal);
      if (res.statusCode !== 200) {
        res.resume();
        // A machine on an earlier release has no outbox route.
        this.#blockedUntil.set(machineId, Date.now() + this.#o.blockedMs);
        logger.warn({ machineId, status: res.statusCode }, 'machine outbox not served');
        return;
      }
      for await (const lines of ndjson(res)) {
        const ops = lines.map((line) => OutboxOpWire.parse(JSON.parse(line)));
        const result = await outbox.apply(machineId, ops, this.#o.apply);
        if (result.refused > 0) logger.warn({ machineId, refused: result.refused }, 'refused ops');
        if (result.appliedSeq > 0) {
          const status = await api.post(machineId, '/runner/outbox/ack', {
            upTo: result.appliedSeq,
          });
          if (status >= 300) logger.warn({ machineId, status }, 'acking the outbox failed');
        }
        if (result.stoppedAt !== null) {
          this.#blockedUntil.set(machineId, Date.now() + this.#o.blockedMs);
          logger.warn(
            { machineId, seq: result.stoppedAt },
            'machine sent an op this release cannot apply; waiting for an update',
          );
          return;
        }
      }
    } catch (err) {
      if (!signal.aborted) logger.info({ machineId, err }, 'machine outbox ended');
    }
  }
}
