import { request } from 'node:http';
import { rm, writeFile } from 'node:fs/promises';
import { disableOutboxCapture, enableOutboxCapture } from '@modelboard/core';
import type { AppDatabase } from '@modelboard/core';
import { internalPaths } from '@modelboard/shared';
import type { RunnerModeStatus, RunnerSwitchInput } from '@modelboard/shared';
import type { Logger } from 'pino';

/** How long the host may take to accept its restart before the API restarts without it. */
const HOST_RESTART_TIMEOUT_MS = 10_000;

export interface RunnerSwitchOptions {
  database: AppDatabase;
  /** `Config.runnerModeFile`; null on PostgreSQL. */
  modeFile: string | null;
  /** Whether the mode file was there when this API started: the mode it runs in. */
  runner: boolean;
  hostSocketPath: string;
  /** Stops this API so its service manager starts it again; null when nothing would. */
  restart: (() => void) | null;
  logger: Logger;
}

/**
 * A machine's switch between instance and runner mode, which its hub asks for during the move
 * (`POST /api/runner/switch`) and to roll one back. The mode lives in a file beside the
 * database that the API and the agent host read at start, so a switch ends with both
 * restarting; agent workers keep running across it.
 */
export class RunnerSwitch {
  readonly #o: RunnerSwitchOptions;

  constructor(options: RunnerSwitchOptions) {
    this.#o = options;
  }

  status(): RunnerModeStatus {
    return { mode: this.#o.runner ? 'runner' : 'instance', refusal: this.#refusal() };
  }

  #refusal(): string | null {
    if (this.#o.modeFile === null) return 'Runner mode needs a SQLite database';
    if (this.#o.restart === null) {
      return 'This computer runs Modelboard outside an install, which cannot restart itself';
    }
    return null;
  }

  /**
   * Sets this machine up for `mode`: capture and the mode file. Only when `status` gives no
   * refusal; the caller answers, then calls `restart`. A repeat does the same again.
   */
  async prepare({ mode }: RunnerSwitchInput): Promise<void> {
    const modeFile = this.#o.modeFile;
    if (this.#refusal() !== null || modeFile === null)
      throw new Error('This machine cannot switch');
    if (mode === 'runner') {
      await enableOutboxCapture(this.#o.database);
      await writeFile(modeFile, '');
    } else {
      await disableOutboxCapture(this.#o.database);
      await rm(modeFile, { force: true });
    }
    this.#o.logger.info({ mode }, 'switched mode; restarting');
  }

  /** Restarts the agent host, then this API. */
  restart(): void {
    void this.#restartHost()
      .catch((err: unknown) => {
        // Its service manager starts it in the new mode whenever it comes back.
        this.#o.logger.warn({ err }, 'the agent host did not take the restart');
      })
      .finally(() => {
        this.#o.restart?.();
      });
  }

  #restartHost(): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          socketPath: this.#o.hostSocketPath,
          path: internalPaths.restart(),
          method: 'POST',
          timeout: HOST_RESTART_TIMEOUT_MS,
        },
        (res) => {
          res.resume();
          if (res.statusCode === 202) resolve();
          else reject(new Error(`the agent host answered ${String(res.statusCode)}`));
        },
      );
      req.on('timeout', () => {
        req.destroy(new Error('the agent host did not answer'));
      });
      req.on('error', reject);
      req.end();
    });
  }
}
