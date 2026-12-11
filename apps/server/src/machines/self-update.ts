import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Release } from '../release.ts';
import { RELEASE_ID } from './link-protocol.ts';

/** The last update this machine started (update.json in the install root). */
const UpdateAttempt = z.object({
  release: z.string(),
  attempts: z.number().int().min(1),
  /** Epoch milliseconds. */
  lastAttemptAt: z.number(),
});
type UpdateAttempt = z.infer<typeof UpdateAttempt>;

const MINUTE = 60_000;

/**
 * How long after its last attempt a release is tried again: 10 minutes (longer than a build
 * takes), then four times longer after each failure, at most a day.
 */
export const retryDelayMs = (attempts: number): number =>
  Math.min(24 * 60 * MINUTE, 10 * MINUTE * 4 ** (attempts - 1));

/** The environment the update script gets; it reads the rest from install.env. */
const UPDATE_ENV = [
  'HOME',
  'USER',
  'LOGNAME',
  'PATH',
  'TMPDIR',
  'LANG',
  'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS',
  'XDG_CONFIG_HOME',
];

/**
 * Starts `scripts/deploy-local.sh --update <target>` of the running release, detached, so it
 * outlives this server, which it restarts once the new release is built. On Linux the script
 * moves itself into its own systemd unit.
 */
export const launchUpdateScript =
  (release: Release, installRoot: string, logger: Logger) =>
  (target: string): void => {
    const env: NodeJS.ProcessEnv = { MODELBOARD_HOME: installRoot };
    for (const name of UPDATE_ENV) if (process.env[name]) env[name] = process.env[name];
    const child = spawn(
      'bash',
      [join(release.dir, 'scripts/deploy-local.sh'), '--update', target],
      {
        cwd: installRoot,
        env,
        detached: true,
        stdio: 'ignore',
      },
    );
    child.on('error', (err) => {
      logger.error({ err, target }, 'starting the update failed');
    });
    child.unref();
  };

export interface SelfUpdaterOptions {
  release: Release;
  logger: Logger;
  now?: () => number;
  /** Starts the update to `target`; it restarts this server when it succeeds. */
  launch?: (target: string) => void;
  /** How often `start` looks again, so a failed release is retried after its delay. */
  checkMs?: number;
}

/**
 * Keeps a machine on its hub's release. Only installs made by scripts/install.sh (with
 * install.env in the install root) update; `dev` never does. An update that fails leaves the
 * old release running; the same release is then tried again only after `retryDelayMs`.
 */
export class SelfUpdater {
  readonly #release: Release;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #launch: ((target: string) => void) | null;
  readonly #statePath: string | null;
  readonly #checkMs: number;
  #queue: Promise<void> = Promise.resolve();
  #timer: NodeJS.Timeout | null = null;

  constructor({
    release,
    logger,
    now = Date.now,
    launch,
    checkMs = 15 * MINUTE,
  }: SelfUpdaterOptions) {
    this.#release = release;
    this.#logger = logger;
    this.#now = now;
    this.#checkMs = checkMs;
    const root = release.id === 'dev' ? null : release.installRoot;
    this.#statePath = root === null ? null : join(root, 'update.json');
    this.#launch = root === null ? null : (launch ?? launchUpdateScript(release, root, logger));
  }

  /** Looks again every `checkMs` at what `hubRelease` returns (null: the link is down). */
  start(hubRelease: () => string | null): void {
    this.#timer = setInterval(() => {
      void this.consider(hubRelease());
    }, this.#checkMs);
    this.#timer.unref();
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
  }

  /** Starts an update to `hubRelease` when this machine should run it and may try now. */
  consider(hubRelease: string | null): Promise<void> {
    this.#queue = this.#queue
      .then(() => this.#consider(hubRelease))
      .catch((err: unknown) => {
        this.#logger.error({ err }, 'self-update failed to start');
      });
    return this.#queue;
  }

  async #consider(target: string | null): Promise<void> {
    const root = this.#release.installRoot;
    if (this.#launch === null || this.#statePath === null || root === null) return;
    if (target === null || target === 'dev' || target === this.#release.id) return;
    if (!RELEASE_ID.test(target)) return;
    // A manual install (deploy-local.sh without the installer) has no service settings to keep.
    if (!existsSync(join(root, 'install.env'))) return;
    const last = await this.#read();
    const now = this.#now();
    if (last?.release === target && now < last.lastAttemptAt + retryDelayMs(last.attempts)) return;
    const attempt: UpdateAttempt = {
      release: target,
      attempts: last?.release === target ? last.attempts + 1 : 1,
      lastAttemptAt: now,
    };
    await this.#write(attempt);
    this.#logger.info(
      { from: this.#release.id, to: target, attempt: attempt.attempts },
      'updating to the hub release',
    );
    this.#launch(target);
  }

  async #read(): Promise<UpdateAttempt | null> {
    if (this.#statePath === null) return null;
    try {
      const parsed = UpdateAttempt.safeParse(JSON.parse(await readFile(this.#statePath, 'utf8')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async #write(attempt: UpdateAttempt): Promise<void> {
    if (this.#statePath === null) return;
    const tmp = `${this.#statePath}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(attempt)}\n`);
    await rename(tmp, this.#statePath);
  }
}
