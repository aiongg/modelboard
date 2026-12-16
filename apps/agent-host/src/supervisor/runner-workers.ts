import { chmodSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Repositories } from '@modelboard/core';
import { AgentId, WorkerHello, workerPaths, WorkerLiveResponse } from '@modelboard/shared';
import type { AgentEntry } from '@modelboard/shared';
import type { Logger } from 'pino';
import { LinkError } from '../link/http.ts';
import type { AgentRecords } from '../sessions/agent-records.ts';
import { recoverAgents } from '../sessions/recovery.ts';
import type { WorkerLauncher } from './launcher.ts';
import { localEndpoint, WorkerGoneError, workerRequest } from './worker-client.ts';

const SOCKET_FILE = /^([0-9a-f-]{36})\.sock$/;
const HELLO_TIMEOUT_MS = 2_000;
const LIVE_TAIL_TIMEOUT_MS = 2_000;

export interface RunnerWorkersDeps {
  launcher: WorkerLauncher;
  socketsDir: string;
  repos: Repositories;
  records: AgentRecords;
  logger: Logger;
  /** Runs before a new worker starts; a failure is logged and ignored. */
  beforeStart?: (agentId: AgentId) => Promise<void>;
  startTimeoutMs?: number;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The workers of a machine in runner mode. The host starts them and finds out whether they are
 * still there with `GET hello`, but never opens their event stream: only the hub's host does,
 * through the relay routes. When a worker is gone the host resets its agent here and tells the
 * hub with a `worker_exited` op, because only this host decides that a worker died.
 */
export class RunnerWorkers {
  readonly #d: RunnerWorkersDeps;
  readonly #starting = new Map<AgentId, Promise<WorkerHello>>();

  constructor(deps: RunnerWorkersDeps) {
    this.#d = deps;
  }

  socketOf(agentId: AgentId): string {
    return join(this.#d.socketsDir, `${agentId}.sock`);
  }

  /** The worker's hello; null when nothing answers on its socket. */
  async hello(agentId: AgentId): Promise<WorkerHello | null> {
    try {
      const reply = await workerRequest(
        localEndpoint(this.socketOf(agentId)),
        'GET',
        workerPaths.hello(),
        undefined,
        HELLO_TIMEOUT_MS,
      );
      if (reply.status !== 200) return null;
      const parsed = WorkerHello.safeParse(reply.body);
      return parsed.success && parsed.data.agentId === agentId ? parsed.data : null;
    } catch (err) {
      if (err instanceof WorkerGoneError) return null;
      throw err;
    }
  }

  /**
   * Stops the agent's worker (its turn and session end) and waits until nothing answers on its
   * socket. One that outlasts `timeoutMs` fails it; trying again is safe.
   */
  async stopAndWait(agentId: AgentId, timeoutMs = 30_000): Promise<void> {
    const endpoint = localEndpoint(this.socketOf(agentId));
    try {
      await workerRequest(endpoint, 'POST', workerPaths.stop(), {});
    } catch (err) {
      if (!(err instanceof WorkerGoneError)) throw err;
    }
    const deadline = Date.now() + timeoutMs;
    while ((await this.hello(agentId)) !== null) {
      if (Date.now() > deadline) {
        throw new LinkError('host_unavailable', 'The chat’s agent did not stop in time');
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  /** Checks every worker socket; the ones nobody answers on are gone (see `gone`). */
  async list(): Promise<{ agentId: AgentId; hello: WorkerHello }[]> {
    const { socketsDir } = this.#d;
    mkdirSync(socketsDir, { recursive: true, mode: 0o700 });
    chmodSync(socketsDir, 0o700);
    const live: { agentId: AgentId; hello: WorkerHello }[] = [];
    for (const name of readdirSync(socketsDir)) {
      const parsed = AgentId.safeParse(SOCKET_FILE.exec(name)?.[1]);
      if (!parsed.success) continue;
      const hello = await this.hello(parsed.data);
      if (hello) live.push({ agentId: parsed.data, hello });
      else await this.gone(parsed.data, 'Interrupted: the agent process stopped.');
    }
    return live;
  }

  /** Start-up: drops stale sockets and resets agents a previous host or worker left mid-turn. */
  async start(): Promise<{ adopted: number; recovered: number }> {
    const live = await this.list();
    const { repos, records, logger } = this.#d;
    const recovered = await recoverAgents(repos, records, 'Interrupted: agent host restarted.', {
      skip: new Set(live.map((w) => w.agentId)),
    });
    for (const { agent, deniedRequests } of recovered) {
      await this.#exited(agent.id, deniedRequests);
    }
    logger.debug({ live: live.length }, 'runner workers checked');
    return { adopted: live.length, recovered: recovered.length };
  }

  /**
   * The agent's worker is not answering: removes its socket and, if the agent was mid-turn,
   * resets it and writes `worker_exited` for the hub.
   */
  async gone(agentId: AgentId, notice: string): Promise<void> {
    const { repos, records, logger } = this.#d;
    try {
      unlinkSync(this.socketOf(agentId));
    } catch {
      // Gone already.
    }
    const reset = await recoverAgents(repos, records, notice, { only: agentId });
    for (const { deniedRequests } of reset) {
      logger.warn({ agentId }, 'agent worker ended mid-turn');
      await this.#exited(agentId, deniedRequests);
    }
  }

  async #exited(agentId: AgentId, denied: string[]): Promise<void> {
    await this.#d.repos.outbox.append({
      tbl: 'worker_exited',
      op: 'exit',
      key: agentId,
      row: { agent_id: agentId, denied },
    });
  }

  /** The agent's worker, started unless it runs. A start that fails leaves a notice. */
  ensure(agentId: AgentId): Promise<WorkerHello> {
    let starting = this.#starting.get(agentId);
    if (!starting) {
      starting = this.#start(agentId).finally(() => {
        this.#starting.delete(agentId);
      });
      this.#starting.set(agentId, starting);
    }
    return starting;
  }

  async #start(agentId: AgentId): Promise<WorkerHello> {
    const { launcher, logger, records } = this.#d;
    const running = await this.hello(agentId);
    if (running) return running;
    try {
      await this.#d.beforeStart?.(agentId);
    } catch (err) {
      logger.warn({ err, agentId }, 'preparing the agent before its worker starts failed');
    }
    try {
      await launcher.launch(agentId, this.socketOf(agentId));
    } catch (err) {
      logger.error({ err, agentId }, 'starting the agent worker failed');
      const reason = err instanceof Error ? err.message : String(err);
      await records.notice(agentId, `Could not start the agent: ${reason}`).catch(() => undefined);
      throw new LinkError('host_unavailable', 'The agent could not be started');
    }
    const deadline = Date.now() + (this.#d.startTimeoutMs ?? 30_000);
    for (;;) {
      const hello = await this.hello(agentId);
      if (hello) return hello;
      if (Date.now() > deadline) {
        logger.error({ agentId }, 'the agent worker did not answer');
        throw new LinkError('host_unavailable', 'The agent did not start in time');
      }
      await delay(100);
    }
  }

  /** The entries the agent's worker published that may not be in its session file yet. */
  async liveTail(agentId: AgentId): Promise<AgentEntry[] | null> {
    try {
      const reply = await workerRequest(
        localEndpoint(this.socketOf(agentId)),
        'GET',
        workerPaths.live(),
        undefined,
        LIVE_TAIL_TIMEOUT_MS,
      );
      if (reply.status !== 200) return [];
      return WorkerLiveResponse.parse(reply.body).entries;
    } catch {
      return null;
    }
  }
}
