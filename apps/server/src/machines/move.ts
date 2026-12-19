import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { NotFoundError, parseSnapshot } from '@modelboard/core';
import type { MachineImportUseCases } from '@modelboard/core';
import {
  internalPaths,
  PreRunnerWorkersResponse,
  RunnerExportPreview,
  runnerApiPaths,
  RunnerModeStatus,
} from '@modelboard/shared';
import type {
  MachineMovePreview,
  MachineMoveState,
  Project,
  RunnerSwitchInput,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { ApiHttpError } from '../http/errors.ts';
import type { MachineLinks } from './machine-links.ts';
import type { PairedMachine } from './registry.ts';

/** How long the machine may take to come back after a switch. */
const HELLO_TIMEOUT_MS = 2 * 60_000;
/** How long the move waits for workers of earlier releases to finish their turns. */
const WORKERS_TIMEOUT_MS = 10 * 60_000;
const POLL_MS = 1_000;
/** One request of the move to the machine, the export aside. */
const CALL_TIMEOUT_MS = 60_000;

export interface MachineMovesOptions {
  links: MachineLinks;
  imports: Pick<MachineImportUseCases, 'previewImport' | 'importMachine'>;
  /** This hub's projects, for the keys of the numberings a machine's projects would join. */
  projects: () => Promise<readonly Project[]>;
  /** Where the export is staged before the import reads it. */
  stagingDir: string;
  logger: Logger;
  /**
   * Moves a newly paired machine (`moveOnLink`) on its link without the owner, when it holds no
   * tasks or chats. Tests that set a machine up in instance mode turn it off.
   */
  moveNew?: boolean;
  helloTimeoutMs?: number;
  workersTimeoutMs?: number;
  pollMs?: number;
}

class MoveError extends Error {}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The message of an API error body, else the body. */
const errorText = (text: string): string => {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === 'string') return parsed.error.message;
  } catch {
    // Not JSON.
  }
  return text.slice(0, 200);
};

/**
 * The move of a paired machine's data into this hub's database (design: the move, once per
 * machine). The owner previews it, then starts it; it runs in the background and shows its phase
 * in the machine list. A move that fails before the import committed rolls the machine back to
 * instance mode, and leaves nothing on the hub.
 */
export class MachineMoves {
  readonly #o: Required<MachineMovesOptions>;
  readonly #states = new Map<string, MachineMoveState>();
  readonly #running = new Set<string>();
  /** Machines to switch back to instance mode when they next come up in runner mode. */
  readonly #rollBack = new Set<string>();

  constructor(options: MachineMovesOptions) {
    this.#o = {
      helloTimeoutMs: HELLO_TIMEOUT_MS,
      workersTimeoutMs: WORKERS_TIMEOUT_MS,
      pollMs: POLL_MS,
      moveNew: true,
      ...options,
    };
  }

  /** The move under way, or the last one that failed; undefined otherwise. */
  state(machineId: string): MachineMoveState | undefined {
    return this.#states.get(machineId);
  }

  /**
   * A move this hub was running when it stopped left its machine `moving`: it goes back to
   * instance mode, and so does the machine once it comes up.
   */
  async recover(): Promise<void> {
    const { registry } = this.#o.links;
    for (const machine of await registry.list()) {
      if (machine.mode !== 'moving') continue;
      await registry.update(machine.id, { mode: 'instance' });
      this.#rollBack.add(machine.id);
      this.#states.set(machine.id, {
        phase: 'failed',
        error: 'This hub restarted during the move. The machine goes back to instance mode.',
      });
    }
  }

  /**
   * For `MachineLinks.onUp`: finishes a rollback the machine was offline for, or moves a newly
   * paired machine.
   */
  linkUp(machineId: string): void {
    if (this.#running.has(machineId)) return;
    if (!this.#rollBack.has(machineId)) {
      if (this.#o.moveNew) void this.#moveNew(machineId);
      return;
    }
    const hello = this.#o.links.hello(machineId);
    if (hello?.mode !== 'runner') {
      this.#rollBack.delete(machineId);
      return;
    }
    this.#switch(machineId, { mode: 'instance' }).then(
      () => {
        this.#rollBack.delete(machineId);
        this.#o.logger.info({ machine: machineId }, 'machine switched back to instance mode');
      },
      (err: unknown) => {
        this.#o.logger.warn({ machine: machineId, err }, 'switching a machine back failed');
      },
    );
  }

  /**
   * A newly paired machine has nothing to preview: unless it holds tasks or chats, it moves now,
   * which also registers its projects on this hub. One that holds some waits for the owner's
   * move. A refusal (offline, an earlier release, mid-turn workers) is tried again on the next
   * link; a move that fails is left to the owner, so a failing machine is not moved again and
   * again.
   */
  async #moveNew(machineId: string): Promise<void> {
    const machine = await this.#o.links.registry.get(machineId);
    if (machine?.moveOnLink !== true || this.#running.has(machineId)) return;
    if (machine.mode !== 'instance') {
      await this.#o.links.registry.update(machineId, { moveOnLink: false });
      return;
    }
    this.#running.add(machineId);
    try {
      const checked = await this.#check(machine);
      if (checked.refusal !== undefined) {
        this.#o.logger.info(
          { machine: machineId, refusal: checked.refusal },
          'a new machine cannot move yet',
        );
        return;
      }
      if (checked.preview && holdsData(checked.preview)) {
        await this.#o.links.registry.update(machineId, { moveOnLink: false });
        this.#o.logger.info({ machine: machineId }, 'a new machine holds data; the owner moves it');
        return;
      }
      this.#o.logger.info({ machine: machineId }, 'moving a new machine to runner mode');
      const moved = await this.#run(machine);
      if (!moved) await this.#o.links.registry.update(machineId, { moveOnLink: false });
    } catch (err) {
      this.#o.logger.warn({ machine: machineId, err }, 'moving a new machine failed');
    } finally {
      this.#running.delete(machineId);
    }
  }

  async preview(machineId: string): Promise<MachineMovePreview> {
    const machine = await this.#machine(machineId);
    if (this.#running.has(machineId)) return { refusal: `${machine.name} is moving`, joins: [] };
    return this.#check(machine);
  }

  /** Checks the machine, then runs the move in the background. Throws the check's refusal. */
  async start(machineId: string): Promise<void> {
    const machine = await this.#machine(machineId);
    if (this.#running.has(machineId))
      throw new ApiHttpError('conflict', `${machine.name} is moving`);
    this.#running.add(machineId);
    this.#states.set(machineId, { phase: 'checking' });
    let checked: MachineMovePreview;
    try {
      checked = await this.#check(machine);
    } catch (err) {
      this.#running.delete(machineId);
      this.#states.delete(machineId);
      throw err;
    }
    if (checked.refusal !== undefined) {
      this.#running.delete(machineId);
      this.#states.delete(machineId);
      throw new ApiHttpError('conflict', checked.refusal);
    }
    void this.#run(machine).finally(() => {
      this.#running.delete(machineId);
    });
  }

  async #machine(machineId: string): Promise<PairedMachine> {
    const machine = await this.#o.links.registry.get(machineId);
    if (!machine) throw new NotFoundError('machine', machineId);
    return machine;
  }

  async #check(machine: PairedMachine): Promise<MachineMovePreview> {
    const { id, name } = machine;
    const refuse = (refusal: string): MachineMovePreview => ({ refusal, joins: [] });
    if (machine.mode === 'runner') return refuse(`${name} already keeps its data on this hub`);
    if (machine.mode === 'moving') return refuse(`${name} is moving`);
    const hello = this.#o.links.hello(id);
    if (!hello) return refuse(`${name} is offline`);
    if (hello.runner === null) {
      return refuse(
        `${name} runs an earlier release of Modelboard. It updates itself to this hub's ` +
          'release; try again after that.',
      );
    }
    const mode = await this.#get(id, runnerApiPaths.mode, RunnerModeStatus);
    if (mode.refusal !== null) return refuse(`${name}: ${mode.refusal}`);
    const workers = await this.#get(
      id,
      `/api/runner/host${internalPaths.preRunnerWorkers()}`,
      PreRunnerWorkersResponse,
    );
    if (workers.busy.length > 0) {
      return refuse(
        `${String(workers.busy.length)} ${workers.busy.length === 1 ? 'chat' : 'chats'} on ` +
          `${name} run an earlier release and are mid-turn. The move can start once they finish.`,
      );
    }
    const preview = await this.#get(id, runnerApiPaths.exportPreview, RunnerExportPreview);
    const plan = await this.#o.imports.previewImport(id, preview.projects);
    const taken = plan.find((p) => p.pathTaken);
    if (taken) {
      return {
        refusal: `This hub has another project of ${name} at ${taken.path}`,
        preview,
        joins: [],
      };
    }
    const keys = new Map((await this.#o.projects()).map((p) => [p.id as string, p.key]));
    return {
      preview,
      joins: plan.flatMap((p) =>
        p.numberingProjectId === null
          ? []
          : [{ projectId: p.id, key: p.oldKey, joinsKey: keys.get(p.numberingProjectId) ?? '' }],
      ),
    };
  }

  #phase(machineId: string, phase: MachineMoveState['phase']): void {
    this.#states.set(machineId, { phase });
    this.#o.logger.info({ machine: machineId, phase }, 'machine move');
  }

  /** True once the machine runs in runner mode; false after a failure, shown in its state. */
  async #run(machine: PairedMachine): Promise<boolean> {
    const { id, name } = machine;
    const { registry } = this.#o.links;
    const file = join(this.#o.stagingDir, `machine-move-${id}.ndjson`);
    let paused = false;
    try {
      this.#phase(id, 'workers');
      await this.#settleWorkers(machine);

      this.#phase(id, 'pausing');
      await registry.update(id, { mode: 'moving' });
      paused = true;
      const since = this.#o.links.hello(id)?.seq ?? 0;
      await this.#switch(id, { mode: 'runner' });

      this.#phase(id, 'restarting');
      await this.#waitForHello(machine, 'runner', since);

      this.#phase(id, 'snapshot');
      await mkdir(this.#o.stagingDir, { recursive: true, mode: 0o700 });
      await this.#download(id, runnerApiPaths.export, file);

      this.#phase(id, 'importing');
      const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');
      const result = await this.#o.imports.importMachine(id, parseSnapshot(lines));

      // The hub's host now reads the machine's outbox from the snapshot's seq, which the import
      // stored, and adopts its workers.
      this.#phase(id, 'resuming');
      await registry.update(id, { mode: 'runner', moveOnLink: false });
      this.#states.delete(id);
      this.#o.logger.info({ machine: id, counts: result.counts }, 'machine moved');
      return true;
    } catch (err) {
      const why = reason(err);
      this.#o.logger.error({ machine: id, err }, 'machine move failed');
      let error = why;
      if (paused) {
        const back = await this.#rollBackNow(machine);
        await registry.update(id, { mode: 'instance' }).catch((updateErr: unknown) => {
          this.#o.logger.error({ machine: id, err: updateErr }, 'resetting the mode failed');
        });
        error = back
          ? `${why}. ${name} is back in instance mode.`
          : `${why}. ${name} goes back to instance mode when it reconnects.`;
      }
      this.#states.set(id, { phase: 'failed', error });
      return false;
    } finally {
      await rm(file, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Stops idle workers of earlier releases, and waits until none is left: a stopped worker exits
   * once it has been quiet a few seconds, and a busy one is stopped once its turn ends.
   */
  async #settleWorkers(machine: PairedMachine): Promise<void> {
    const deadline = Date.now() + this.#o.workersTimeoutMs;
    for (;;) {
      const { idle, busy } = await this.#call(
        machine.id,
        'POST',
        `/api/runner/host${internalPaths.stopPreRunnerWorkers()}`,
        PreRunnerWorkersResponse,
      );
      if (idle.length === 0 && busy.length === 0) return;
      if (Date.now() > deadline) {
        throw new MoveError(
          `${String(idle.length + busy.length)} ${idle.length + busy.length === 1 ? 'chat' : 'chats'} ` +
            `on ${machine.name} on an earlier release did not stop`,
        );
      }
      await sleep(this.#o.pollMs);
    }
  }

  async #waitForHello(
    machine: PairedMachine,
    mode: 'instance' | 'runner',
    since: number,
  ): Promise<void> {
    const deadline = Date.now() + this.#o.helloTimeoutMs;
    for (;;) {
      const hello = this.#o.links.hello(machine.id);
      if (hello && hello.seq > since && hello.mode === mode) return;
      if (Date.now() > deadline) {
        throw new MoveError(
          `${machine.name} did not come back in ${mode} mode within ` +
            `${String(Math.round(this.#o.helloTimeoutMs / 1000))} s`,
        );
      }
      await sleep(Math.min(this.#o.pollMs, 100));
    }
  }

  /** Switches the machine back to instance mode now; false when it could not be reached. */
  async #rollBackNow(machine: PairedMachine): Promise<boolean> {
    const since = this.#o.links.hello(machine.id)?.seq;
    try {
      if (since === undefined) throw new MoveError(`${machine.name} is offline`);
      await this.#switch(machine.id, { mode: 'instance' });
      await this.#waitForHello(machine, 'instance', since);
      return true;
    } catch (err) {
      this.#o.logger.warn({ machine: machine.id, err }, 'rolling the machine back failed');
      this.#rollBack.add(machine.id);
      return false;
    }
  }

  async #switch(machineId: string, input: RunnerSwitchInput): Promise<void> {
    const { status, text } = await linkCall(
      this.#o.links,
      machineId,
      'POST',
      runnerApiPaths.switch,
      input,
    );
    if (status !== 202) {
      throw new MoveError(`The switch to ${input.mode} mode failed: ${errorText(text)}`);
    }
  }

  #get<T extends z.ZodType>(machineId: string, path: string, schema: T): Promise<z.infer<T>> {
    return this.#call(machineId, 'GET', path, schema);
  }

  async #call<T extends z.ZodType>(
    machineId: string,
    method: string,
    path: string,
    schema: T,
  ): Promise<z.infer<T>> {
    // The machine's API takes writes only as JSON.
    const body = method === 'GET' ? undefined : {};
    const { status, text } = await linkCall(this.#o.links, machineId, method, path, body);
    if (status !== 200) {
      throw new MoveError(`The machine answered ${String(status)} to ${path}: ${errorText(text)}`);
    }
    return schema.parse(JSON.parse(text));
  }

  #download(machineId: string, path: string, file: string): Promise<void> {
    const stream = this.#o.links.request(machineId, { ':method': 'GET', ':path': path });
    if (!stream) return Promise.reject(new MoveError('The machine went offline'));
    return new Promise((resolve, reject) => {
      stream.on('error', reject);
      stream.on('response', (headers) => {
        const status = headers[':status'] ?? 502;
        if (status !== 200) {
          stream.close();
          reject(new MoveError(`The machine answered ${String(status)} to the export`));
          return;
        }
        pipeline(stream, createWriteStream(file, { mode: 0o600 })).then(resolve, reject);
      });
      stream.end();
    });
  }
}

/** Tables whose rows a new machine still has once it has projects open: nothing to preview. */
const SETUP_TABLES = new Set(['projects', 'boards']);

/** The machine has tasks, chats or cards, which the owner sees in the preview before they move. */
const holdsData = (preview: RunnerExportPreview): boolean =>
  Object.entries(preview.counts).some(([table, count]) => count > 0 && !SETUP_TABLES.has(table));

/** One JSON request to the machine over its link; the body of the answer as text. */
export const linkCall = (
  links: MachineLinks,
  machineId: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; text: string }> =>
  new Promise((resolve, reject) => {
    const stream = links.request(machineId, {
      ':method': method,
      ':path': path,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    });
    if (!stream) {
      reject(new MoveError('The machine is offline'));
      return;
    }
    let status = 0;
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      stream.close();
    }, CALL_TIMEOUT_MS);
    stream.on('error', () => undefined);
    stream.on('response', (headers) => {
      status = headers[':status'] ?? 502;
    });
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('close', () => {
      clearTimeout(timer);
      if (status === 0) reject(new MoveError('The machine did not answer'));
      else resolve({ status, text: Buffer.concat(chunks).toString('utf8') });
    });
    stream.end(body === undefined ? undefined : JSON.stringify(body));
  });
