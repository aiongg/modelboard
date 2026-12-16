import { readFileSync } from 'node:fs';
import type { AgentId } from '@modelboard/shared';
import type { Logger } from 'pino';

/** Free memory of the machine, for admitting turns. */
export interface MemoryProbe {
  /** Bytes available for new work, or null when unknown (turns are then admitted). */
  availableBytes: () => number | null;
}

/** `MemAvailable` from /proc/meminfo; unknown where there is none (macOS), so nothing waits. */
export class ProcMeminfoProbe implements MemoryProbe {
  availableBytes(): number | null {
    try {
      const match = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync('/proc/meminfo', 'utf8'));
      return match ? Number(match[1]) * 1024 : null;
    } catch {
      return null;
    }
  }
}

export interface SlotSchedulerOptions {
  /** MAX_RUNNING_AGENTS. */
  maxRunning: number;
  /** MIN_FREE_MEMORY: a turn starts only while at least this much memory is available. */
  minFreeBytes: number;
  probe: MemoryProbe;
  logger: Logger;
  /** How often a turn waiting for memory checks again. */
  recheckMs?: number;
}

interface Waiter {
  agentId: AgentId;
  grant: (() => void) | null;
  waitedForMemory: boolean;
}

/**
 * The agent host's turn slots across all workers. Turns are admitted in the order they asked,
 * each when fewer than `maxRunning` turns run and enough memory is free; a turn waiting for memory
 * holds up the turns behind it, so a long queue cannot starve it.
 */
export class SlotScheduler {
  readonly #o: Required<SlotSchedulerOptions>;
  readonly #held = new Set<AgentId>();
  readonly #queue: Waiter[] = [];
  #timer: NodeJS.Timeout | null = null;

  constructor(options: SlotSchedulerOptions) {
    this.#o = { recheckMs: 5_000, ...options };
  }

  get running(): number {
    return this.#held.size;
  }

  /** No turn waits and a slot is free (memory aside). */
  get free(): boolean {
    return this.#queue.length === 0 && this.#held.size < this.#o.maxRunning;
  }

  get queued(): AgentId[] {
    return this.#queue.map((w) => w.agentId);
  }

  /**
   * Asks for a slot for the agent's next turn. True when it was admitted at once; otherwise
   * `grant` is called when it is admitted.
   */
  request(agentId: AgentId, grant: () => void): boolean {
    if (this.#held.has(agentId)) return true;
    const waiting = this.#queue.find((w) => w.agentId === agentId);
    if (waiting) {
      waiting.grant = grant;
      return false;
    }
    const waiter: Waiter = { agentId, grant: null, waitedForMemory: false };
    this.#queue.push(waiter);
    this.#pump();
    if (this.#held.has(agentId)) return true;
    waiter.grant = grant;
    return false;
  }

  /** Counts a slot a worker already held when this host adopted it; may exceed the limit. */
  hold(agentId: AgentId): void {
    this.#held.add(agentId);
  }

  /** Gives back the agent's slot, or withdraws its request. */
  release(agentId: AgentId): void {
    const index = this.#queue.findIndex((w) => w.agentId === agentId);
    if (index >= 0) this.#queue.splice(index, 1);
    if (this.#held.delete(agentId) || index === 0) this.#pump();
  }

  close(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #pump(): void {
    const { maxRunning, minFreeBytes, probe, logger } = this.#o;
    while (this.#queue.length > 0 && this.#held.size < maxRunning) {
      const head = this.#queue[0];
      if (!head) return;
      const available = probe.availableBytes();
      if (available !== null && available < minFreeBytes) {
        if (!head.waitedForMemory) {
          head.waitedForMemory = true;
          logger.info(
            { agentId: head.agentId, availableBytes: available, minFreeBytes },
            'turn waits for free memory',
          );
        }
        this.#recheckLater();
        return;
      }
      this.#queue.shift();
      this.#held.add(head.agentId);
      if (head.waitedForMemory) {
        logger.info({ agentId: head.agentId, availableBytes: available }, 'turn admitted');
      }
      head.grant?.();
    }
  }

  #recheckLater(): void {
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#pump();
    }, this.#o.recheckMs);
    this.#timer.unref();
  }
}

/** Turn slots per machine, each with its own count and no memory gate: the hub cannot see a machine's memory. */
export class MachineSlots {
  readonly #schedulers = new Map<string, SlotScheduler>();
  readonly #maxRunning: number;
  readonly #logger: Logger;

  constructor(maxRunning: number, logger: Logger) {
    this.#maxRunning = maxRunning;
    this.#logger = logger;
  }

  of(machineId: string): SlotScheduler {
    let scheduler = this.#schedulers.get(machineId);
    if (!scheduler) {
      scheduler = new SlotScheduler({
        maxRunning: this.#maxRunning,
        minFreeBytes: 0,
        probe: { availableBytes: () => null },
        logger: this.#logger,
      });
      this.#schedulers.set(machineId, scheduler);
    }
    return scheduler;
  }

  close(): void {
    for (const scheduler of this.#schedulers.values()) scheduler.close();
  }
}
