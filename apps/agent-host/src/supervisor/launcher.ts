import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AgentId } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { RunningWorker } from '../worker/worker.ts';

/** Starts an agent's worker, which then serves `socketPath`. Resolves once it was started. */
export interface WorkerLauncher {
  launch: (agentId: AgentId, socketPath: string) => Promise<void>;
}

export const workerUnitName = (agentId: AgentId): string => `modelboard-agent-${agentId}`;

/** The worker entry inside a release folder. */
export const WORKER_ENTRY = 'apps/agent-host/dist/worker.js';

/**
 * A login shell gives the agent the owner's environment. The entry and the agent id reach it as
 * positional parameters, never as part of the command string.
 */
const loginShellArgs = (release: string, agentId: AgentId): string[] => [
  '-lc',
  'exec node "$0" --agent "$1"',
  join(release, WORKER_ENTRY),
  agentId,
];

/** Real path of the release folder a new worker runs from; throws when it has no worker build. */
const workerRelease = async (releaseDir: string): Promise<string> => {
  const release = await realpath(releaseDir);
  await access(join(release, WORKER_ENTRY)).catch(() => {
    throw new Error(`No worker build in ${release}: ${WORKER_ENTRY} is missing`);
  });
  return release;
};

export interface SystemdRunSpec {
  agentId: AgentId;
  /** Real path of the release folder. */
  release: string;
  memoryMax: string;
  env: Readonly<Record<string, string>>;
  /** Variables the unit takes from systemd-run's environment, so no value is on its command line. */
  passEnv?: readonly string[];
  shell: string;
}

/** Arguments of `systemd-run` for one worker unit. */
export const systemdRunArgs = (spec: SystemdRunSpec): string[] => [
  '--user',
  `--unit=${workerUnitName(spec.agentId)}`,
  `--description=Modelboard agent ${spec.agentId}`,
  '--collect',
  '--quiet',
  `--property=MemoryMax=${spec.memoryMax}`,
  // By default systemd stops the whole unit when one of its processes is OOM-killed; keep the
  // agent running and lose only the process that was too big.
  '--property=OOMPolicy=continue',
  '--property=KillMode=mixed',
  '--property=TimeoutStopSec=30',
  `--working-directory=${spec.release}`,
  ...Object.entries(spec.env).map(([name, value]) => `--setenv=${name}=${value}`),
  ...(spec.passEnv ?? []).map((name) => `--setenv=${name}`),
  spec.shell,
  ...loginShellArgs(spec.release, spec.agentId),
];

export type ExecFile = (file: string, args: readonly string[]) => Promise<unknown>;

export interface SystemdWorkerLauncherOptions {
  /** Release folder, possibly the `current` symlink; resolved at each start. */
  releaseDir: string;
  memoryMax: string;
  /** Environment the worker needs that a login shell does not give it. */
  env: Readonly<Record<string, string>>;
  /** Secrets the worker takes from this process's environment (see `SystemdRunSpec`). */
  passEnv?: readonly string[];
  logger: Logger;
  shell: string;
  exec?: ExecFile;
  /** Pause before another try while a previous unit of the same name is still going away. */
  retryDelayMs?: number;
}

const ATTEMPTS = 3;

/**
 * Starts each worker as its own transient user unit, `modelboard-agent-<agentId>`, so restarting
 * the agent host's unit never touches it.
 */
export class SystemdWorkerLauncher implements WorkerLauncher {
  readonly #o: SystemdWorkerLauncherOptions;
  readonly #exec: ExecFile;

  constructor(options: SystemdWorkerLauncherOptions) {
    this.#o = options;
    const run = promisify(execFile);
    this.#exec = options.exec ?? ((file, args) => run(file, [...args], { timeout: 30_000 }));
  }

  async launch(agentId: AgentId): Promise<void> {
    const id = AgentId.parse(agentId);
    const release = await workerRelease(this.#o.releaseDir);
    const args = systemdRunArgs({
      agentId: id,
      release,
      memoryMax: this.#o.memoryMax,
      env: this.#o.env,
      ...(this.#o.passEnv && { passEnv: this.#o.passEnv }),
      shell: this.#o.shell,
    });
    for (let attempt = 1; ; attempt++) {
      try {
        await this.#exec('systemd-run', args);
        this.#o.logger.info({ agentId: id, release }, 'started agent worker');
        return;
      } catch (err) {
        if (attempt >= ATTEMPTS) throw err;
        this.#o.logger.warn({ err, agentId: id, attempt }, 'starting the worker failed; retrying');
        await new Promise((resolve) => setTimeout(resolve, this.#o.retryDelayMs ?? 1_000));
      }
    }
  }
}

export interface DetachedWorkerLauncherOptions {
  /** Release folder, possibly the `current` symlink; resolved at each start. */
  releaseDir: string;
  /** Added to this process's environment for the worker. */
  env: Readonly<Record<string, string>>;
  /** Where each worker's output goes, as `<agentId>.log`. */
  logDir: string;
  logger: Logger;
  shell: string;
}

/**
 * Starts each worker as a process leading its own process group, so it outlives the agent host.
 * For systems without systemd; the worker has no memory limit. A service manager that kills by
 * cgroup (systemd) would still stop it with the host.
 */
export class DetachedWorkerLauncher implements WorkerLauncher {
  readonly #o: DetachedWorkerLauncherOptions;

  constructor(options: DetachedWorkerLauncherOptions) {
    this.#o = options;
  }

  async launch(agentId: AgentId): Promise<void> {
    const id = AgentId.parse(agentId);
    const release = await workerRelease(this.#o.releaseDir);
    await mkdir(this.#o.logDir, { recursive: true, mode: 0o700 });
    const log = await open(join(this.#o.logDir, `${id}.log`), 'a', 0o600);
    try {
      const child = spawn(this.#o.shell, loginShellArgs(release, id), {
        cwd: release,
        env: { ...process.env, ...this.#o.env },
        detached: true,
        stdio: ['ignore', log.fd, log.fd],
      });
      // Rejects when the shell cannot be started.
      await once(child, 'spawn');
      child.unref();
      this.#o.logger.info({ agentId: id, release, pid: child.pid }, 'started agent worker');
    } finally {
      await log.close();
    }
  }
}

export type InProcessWorkerFactory = (
  agentId: AgentId,
  socketPath: string,
) => Promise<RunningWorker>;

/** Runs workers inside this process: for tests, and for development with WORKER_MODE=inprocess. */
export class InProcessWorkerLauncher implements WorkerLauncher {
  readonly #factory: InProcessWorkerFactory;
  readonly #workers = new Map<AgentId, RunningWorker>();

  constructor(factory: InProcessWorkerFactory) {
    this.#factory = factory;
  }

  get workers(): ReadonlyMap<AgentId, RunningWorker> {
    return this.#workers;
  }

  async launch(agentId: AgentId, socketPath: string): Promise<void> {
    const worker = await this.#factory(AgentId.parse(agentId), socketPath);
    this.#workers.set(agentId, worker);
    void worker.exited.then(() => {
      if (this.#workers.get(agentId) === worker) this.#workers.delete(agentId);
    });
  }

  /** Stops every worker; they share this process, so they cannot outlive it. */
  async shutdown(notice: string): Promise<void> {
    await Promise.all([...this.#workers.values()].map((w) => w.shutdown(notice)));
  }
}
