import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentId } from '@modelboard/shared';
import type { Logger } from 'pino';
import { workerUnitName } from './launcher.ts';

/**
 * Display names for the box's build-broker. It labels the cgroup units whose CPU it reports with
 * the first line of `$XDG_RUNTIME_DIR/build-broker/names/<unit>`; any harness may write there.
 * Everything here is best-effort: a failure is logged at debug and never reaches the agent.
 */
export interface BrokerNamesOptions {
  /** `XDG_RUNTIME_DIR`; without it nothing is written. */
  runtimeDir: string | undefined;
  /** The agent's label: its title, plus its task's key and title; null when it is unknown. */
  describe: (agentId: AgentId) => Promise<string | null>;
  logger: Logger;
  /** How often the names of tracked agents are written again, to pick up renames. */
  refreshMs?: number;
}

const REFRESH_MS = 30_000;

export class BrokerNames {
  readonly #o: BrokerNamesOptions;
  readonly #dir: string | null;
  readonly #tracked = new Set<AgentId>();
  readonly #written = new Map<AgentId, string>();
  #timer: NodeJS.Timeout | null = null;

  constructor(options: BrokerNamesOptions) {
    this.#o = options;
    this.#dir = options.runtimeDir ? join(options.runtimeDir, 'build-broker', 'names') : null;
  }

  /** Names the agent's unit now and again at each refresh, until `untrack`. */
  track(agentId: AgentId): void {
    if (!this.#dir) return;
    this.#tracked.add(agentId);
    void this.write(agentId);
    this.#timer ??= setInterval(() => {
      for (const id of this.#tracked) void this.write(id);
    }, this.#o.refreshMs ?? REFRESH_MS);
    this.#timer.unref();
  }

  /** The unit is gone for good: removes its name file. */
  untrack(agentId: AgentId): void {
    if (!this.#dir) return;
    this.#tracked.delete(agentId);
    this.#written.delete(agentId);
    if (this.#tracked.size === 0 && this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    rm(this.#fileOf(agentId), { force: true }).catch((err: unknown) => {
      this.#o.logger.debug({ err, agentId }, 'removing the build-broker name failed');
    });
  }

  /** Writes the agent's name file when its label changed since the last write. */
  async write(agentId: AgentId): Promise<void> {
    if (!this.#dir) return;
    try {
      const label = await this.#o.describe(agentId);
      // Untracked while the lookup ran: writing now would leave a file nothing removes.
      if (label === null || !this.#tracked.has(agentId)) return;
      const line = label.replace(/\s+/g, ' ').trim();
      if (line === '' || this.#written.get(agentId) === line) return;
      await mkdir(this.#dir, { recursive: true, mode: 0o700 });
      const file = this.#fileOf(agentId);
      const tmp = `${file}.tmp`;
      await writeFile(tmp, `${line}\n`, { mode: 0o600 });
      await rename(tmp, file);
      this.#written.set(agentId, line);
    } catch (err) {
      this.#o.logger.debug({ err, agentId }, 'writing the build-broker name failed');
    }
  }

  #fileOf(agentId: AgentId): string {
    return join(this.#dir ?? '', `${workerUnitName(agentId)}.service`);
  }
}
