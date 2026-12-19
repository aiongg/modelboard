import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toTimestamp } from '@modelboard/shared';
import type { MachineUpdateAttempt, ReleaseVsHub } from '@modelboard/shared';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Release } from '../release.ts';
import { RELEASE_ID } from './link-protocol.ts';
import type { HubRelease } from './link-protocol.ts';

/** update.json in the install root. */
const UpdateState = z.object({
  /** The last update this machine started. */
  attempt: z
    .object({
      release: z.string(),
      attempts: z.number().int().min(1),
      /** Epoch milliseconds. */
      lastAttemptAt: z.number(),
    })
    .optional(),
  /** The last hub release this machine would not run, so it is reported once. */
  refused: z.string().optional(),
});
type UpdateState = z.infer<typeof UpdateState>;

/**
 * Whether a machine on `own` may move to the hub's `target`: only to a later release, since
 * an earlier one fails on a database that a later one has migrated. A release without a time
 * predates releases carrying one, so it is the earlier; a target without one is never shown
 * to be later.
 */
export const isLaterRelease = (target: HubRelease, own: Pick<Release, 'time'>): boolean =>
  target.time !== null && (own.time === null || target.time > own.time);

/** How `own` compares with the hub's release, by `isLaterRelease`. */
export const releaseVsHub = (own: HubRelease, hub: HubRelease): ReleaseVsHub => {
  if (own.id === hub.id) return 'same';
  if (isLaterRelease(hub, own)) return 'behind';
  if (isLaterRelease(own, hub)) return 'ahead';
  return 'different';
};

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
 * Keeps a machine on its hub's release, moving only to later releases (`isLaterRelease`). Only
 * installs made by scripts/install.sh (with install.env in the install root) update; `dev`
 * never does. An update that fails leaves the old release running (deploy-local.sh rolls back
 * a release whose API does not come up); the same release is then tried again only after
 * `retryDelayMs`.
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
  start(hubRelease: () => HubRelease | null): void {
    this.#timer = setInterval(() => {
      void this.consider(hubRelease());
    }, this.#checkMs);
    this.#timer.unref();
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
  }

  /** The last update started, while this machine does not run its release yet. */
  async pending(): Promise<MachineUpdateAttempt | null> {
    const attempt = (await this.#read()).attempt;
    if (!attempt || attempt.release === this.#release.id) return null;
    return {
      release: attempt.release,
      attempts: attempt.attempts,
      lastAttemptAt: toTimestamp(new Date(attempt.lastAttemptAt)),
      nextAttemptAt: toTimestamp(
        new Date(attempt.lastAttemptAt + retryDelayMs(attempt.attempts)),
      ),
    };
  }

  /** Starts an update to `hubRelease` when this machine should run it and may try now. */
  consider(hubRelease: HubRelease | null): Promise<void> {
    this.#queue = this.#queue
      .then(() => this.#consider(hubRelease))
      .catch((err: unknown) => {
        this.#logger.error({ err }, 'self-update failed to start');
      });
    return this.#queue;
  }

  async #consider(target: HubRelease | null): Promise<void> {
    const root = this.#release.installRoot;
    if (this.#launch === null || this.#statePath === null || root === null) return;
    if (target === null || target.id === 'dev' || target.id === this.#release.id) return;
    if (!RELEASE_ID.test(target.id)) return;
    // A manual install (deploy-local.sh without the installer) has no service settings to keep.
    if (!existsSync(join(root, 'install.env'))) return;
    const state = await this.#read();
    if (!isLaterRelease(target, this.#release)) {
      if (state.refused === target.id) return;
      this.#logger.warn(
        { from: this.#release.id, to: target.id },
        'the hub runs a release that is not later than this one; staying on this one',
      );
      await this.#write({ ...state, refused: target.id });
      return;
    }
    const last = state.attempt;
    const now = this.#now();
    if (last?.release === target.id && now < last.lastAttemptAt + retryDelayMs(last.attempts)) {
      return;
    }
    const attempt = {
      release: target.id,
      attempts: last?.release === target.id ? last.attempts + 1 : 1,
      lastAttemptAt: now,
    };
    await this.#write({ ...state, attempt });
    this.#logger.info(
      { from: this.#release.id, to: target.id, attempt: attempt.attempts },
      'updating to the hub release',
    );
    this.#launch(target.id);
  }

  async #read(): Promise<UpdateState> {
    if (this.#statePath === null) return {};
    try {
      const parsed = UpdateState.safeParse(JSON.parse(await readFile(this.#statePath, 'utf8')));
      return parsed.success ? parsed.data : {};
    } catch {
      return {};
    }
  }

  async #write(state: UpdateState): Promise<void> {
    if (this.#statePath === null) return;
    const tmp = `${this.#statePath}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(state)}\n`);
    await rename(tmp, this.#statePath);
  }
}
