import { readFile } from 'node:fs/promises';
import { ioReply, NotFoundError, toWire, UnavailableError } from '@modelboard/core';
import type { IoCall, Repositories } from '@modelboard/core';
import {
  ApiErrorBody,
  internalApiPaths,
  RewindAgentResponse,
  RunnerLaunchResponse,
  RunnerWorkersResponse,
  runnerHostPaths,
} from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  RewindAgentInput,
  RunnerLaunchInput,
  RunnerRewindInput,
  WorkerHello,
} from '@modelboard/shared';
import { LinkError } from '../link/http.ts';
import { workerRequest } from '../supervisor/worker-client.ts';
import type { WorkerEndpoint, WorkerReply } from '../supervisor/worker-client.ts';

/** Starting a worker can take as long as the machine's own start (30 s) plus the link. */
const LAUNCH_TIMEOUT_MS = 40_000;
const FORK_TIMEOUT_MS = 60_000;
/** The machine stops the agent's worker, waits for it to exit, then copies its session. */
const REWIND_TIMEOUT_MS = 55_000;

export interface PeerFiles {
  socket: string;
  secret: string;
}

/** The machine's answer was an error, not a worker's. */
export const failure = (reply: WorkerReply, what: string): Error => {
  const parsed = ApiErrorBody.safeParse(reply.body);
  const message = parsed.success ? parsed.data.error.message : `${what} answered ${reply.status}`;
  if (parsed.success && parsed.data.error.code === 'machine_unavailable') {
    return new LinkError('machine_unavailable', message);
  }
  if (reply.status === 404) return new NotFoundError('resource', what);
  return new LinkError('host_unavailable', message);
};

/**
 * A runner-mode machine's workers, as the hub's host reaches them: through the hub's peer
 * socket, `/internal/machines/<id>/runner/host/...`, over the machine's link.
 */
/** How long a machine may take to answer one call of a port of its computer. */
const IO_TIMEOUT_MS = 60_000;

export class RemoteWorkers {
  readonly #files: PeerFiles;
  readonly #repos: Repositories;

  constructor(files: PeerFiles, repos: Repositories) {
    this.#files = files;
    this.#repos = repos;
  }

  /** The routes of the machine's host. */
  hostEndpoint(machineId: string): WorkerEndpoint {
    return {
      socketPath: this.#files.socket,
      path: (path) => internalApiPaths.machine(machineId, `${runnerHostPaths.mount()}${path}`),
      headers: async () => ({
        authorization: `Bearer ${(await readFile(this.#files.secret, 'utf8')).trim()}`,
      }),
    };
  }

  /** The ports of the machine's computer (`linkIoPorts`), through the machine's API. */
  ioCall(machineId: string): IoCall {
    const endpoint: WorkerEndpoint = {
      socketPath: this.#files.socket,
      path: (path) => internalApiPaths.machine(machineId, path),
      headers: async () => ({
        authorization: `Bearer ${(await readFile(this.#files.secret, 'utf8')).trim()}`,
      }),
    };
    return async (port, method, args) => {
      let reply: WorkerReply;
      try {
        reply = await workerRequest(
          endpoint,
          'POST',
          `/runner/io/${port}/${method}`,
          { args: toWire(args) },
          IO_TIMEOUT_MS,
        );
      } catch (err) {
        throw new UnavailableError(err instanceof Error ? err.message : String(err));
      }
      return ioReply(reply.status, JSON.stringify(reply.body ?? null));
    };
  }

  /** The agent's worker socket, through the machine's host. */
  workerEndpoint(machineId: string, agentId: AgentId): WorkerEndpoint {
    const host = this.hostEndpoint(machineId);
    return {
      ...host,
      path: (workerPath) => host.path(runnerHostPaths.relay(agentId, workerPath)),
    };
  }

  /** The hub's rows for the agent and its project, which the machine's workers read. */
  async rows(agentId: AgentId): Promise<RunnerLaunchInput> {
    const agent = await this.#repos.agents.findById(agentId);
    if (!agent) throw new NotFoundError('agent', agentId);
    const project = await this.#repos.projects.findById(agent.projectId);
    if (!project) throw new NotFoundError('project', agent.projectId);
    return { agent, project };
  }

  /** Writes the rows on the machine and starts the agent's worker unless it runs. */
  async launch(machineId: string, agentId: AgentId): Promise<WorkerHello> {
    const path = runnerHostPaths.worker(agentId);
    const reply = await workerRequest(
      this.hostEndpoint(machineId),
      'POST',
      path,
      await this.rows(agentId),
      LAUNCH_TIMEOUT_MS,
    );
    if (reply.status !== 200) throw failure(reply, path);
    return RunnerLaunchResponse.parse(reply.body).hello;
  }

  async list(machineId: string): Promise<RunnerWorkersResponse['workers']> {
    const path = runnerHostPaths.workers();
    const reply = await workerRequest(this.hostEndpoint(machineId), 'GET', path);
    if (reply.status !== 200) throw failure(reply, path);
    return RunnerWorkersResponse.parse(reply.body).workers;
  }

  /** Puts a fork's conversation in place on the machine, which holds the original's files. */
  async fork(machineId: string, agentId: AgentId): Promise<void> {
    const path = runnerHostPaths.fork(agentId);
    const reply = await workerRequest(
      this.hostEndpoint(machineId),
      'POST',
      path,
      await this.rows(agentId),
      FORK_TIMEOUT_MS,
    );
    if (reply.status < 200 || reply.status >= 300) throw failure(reply, path);
  }

  /** Rewinds the chat on the machine, which holds its session files; answers the machine's agent. */
  async rewind(machineId: string, agentId: AgentId, rewind: RewindAgentInput): Promise<Agent> {
    const path = runnerHostPaths.rewind(agentId);
    const body: RunnerRewindInput = { rows: await this.rows(agentId), rewind };
    const reply = await workerRequest(
      this.hostEndpoint(machineId),
      'POST',
      path,
      body,
      REWIND_TIMEOUT_MS,
    );
    if (reply.status === 200) return RewindAgentResponse.parse(reply.body).agent;
    const parsed = ApiErrorBody.safeParse(reply.body);
    // A refusal is final; anything else may pass.
    if (parsed.success && parsed.data.error.code === 'validation_failed') {
      throw new LinkError('validation_failed', parsed.data.error.message);
    }
    throw failure(reply, path);
  }
}
