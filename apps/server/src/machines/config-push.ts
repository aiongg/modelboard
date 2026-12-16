import type { Repositories } from '@modelboard/core';
import { runnerApiPaths } from '@modelboard/shared';
import type { Agent, AgentId, Project, ProjectEvent, ProjectId } from '@modelboard/shared';
import type { Logger } from 'pino';
import type { MachineLinks } from './machine-links.ts';

/** Changes of one row within this time go out as one push, with the row's value at that time. */
const COALESCE_MS = 50;
const RETRY_MS = [1_000, 5_000, 20_000] as const;
const PUSH_TIMEOUT_MS = 15_000;
/** Rows sent at once in a snapshot. */
const SNAPSHOT_PARALLEL = 4;

interface Source {
  watchAll(
    listener: (projectId: ProjectId, event: ProjectEvent) => void,
    end: () => void,
  ): () => void;
}

const configOf = (agent: Agent): string =>
  JSON.stringify([
    agent.title,
    agent.model,
    agent.effort,
    agent.account,
    agent.taskId,
    agent.role,
    agent.closedAt,
    agent.pendingPickup,
    agent.parentAgentId,
    agent.forkedFrom,
    agent.freshStart,
  ]);

/**
 * Copies the hub's config rows of a machine's projects and agents to the machine, over its link:
 * `PUT /api/runner/agents/<id>/config` and `/projects/<id>`. It watches the events the hub's API
 * and host publish, sends each row's current value (last value wins, changes of a moment
 * coalesced), and sends a snapshot of all of a machine's rows when its link comes up. A row whose
 * config columns did not change since the last push is not sent again, which covers the events
 * for runtime changes the machine sent itself.
 */
export class ConfigPush {
  readonly #repos: Pick<Repositories, 'agents' | 'projects'>;
  readonly #machines: MachineLinks;
  readonly #logger: Logger;
  /** What the machine holds now, by row: the agent's config columns, the project's row. */
  readonly #sent = new Map<string, string>();
  readonly #pending = new Map<string, NodeJS.Timeout>();
  #stop: (() => void) | null = null;
  #closed = false;

  constructor(deps: {
    repos: Pick<Repositories, 'agents' | 'projects'>;
    machines: MachineLinks;
    logger: Logger;
  }) {
    this.#repos = deps.repos;
    this.#machines = deps.machines;
    this.#logger = deps.logger;
  }

  watch(source: Source): void {
    this.#stop = source.watchAll(
      (projectId, event) => {
        if (event.type === 'agent.upserted') this.#schedule({ agent: event.agent.id, projectId });
        else if (event.type === 'project.upserted') this.#schedule({ projectId });
      },
      () => undefined,
    );
  }

  close(): void {
    this.#closed = true;
    this.#stop?.();
    for (const timer of this.#pending.values()) clearTimeout(timer);
    this.#pending.clear();
  }

  /** The machine's link came up: send all its rows again, since it may have missed any. */
  async snapshot(machineId: string): Promise<void> {
    for (const key of this.#sent.keys())
      if (key.startsWith(`${machineId}:`)) this.#sent.delete(key);
    const projects = (await this.#repos.projects.list()).filter((p) => p.machineId === machineId);
    for (const project of projects) await this.#sendProject(machineId, project);
    const agents = (
      await Promise.all(projects.map((p) => this.#repos.agents.listByProject(p.id)))
    ).flat();
    for (let i = 0; i < agents.length; i += SNAPSHOT_PARALLEL) {
      await Promise.all(
        agents
          .slice(i, i + SNAPSHOT_PARALLEL)
          .map((agent) => this.#sendAgent(machineId, agent.id, 0)),
      );
    }
  }

  #schedule(row: { agent?: AgentId; projectId: ProjectId }): void {
    if (this.#closed) return;
    const key = row.agent ?? row.projectId;
    if (this.#pending.has(key)) return;
    this.#pending.set(
      key,
      setTimeout(() => {
        this.#pending.delete(key);
        this.#flush(row).catch((err: unknown) => {
          this.#logger.warn({ err, row: key }, 'pushing config to a machine failed');
        });
      }, COALESCE_MS),
    );
  }

  async #flush(row: { agent?: AgentId; projectId: ProjectId }): Promise<void> {
    const project = await this.#repos.projects.findById(row.projectId);
    // Rows of the hub's own projects go nowhere; a machine that is offline gets a snapshot.
    if (!project?.machineId || !this.#machines.isOnline(project.machineId)) return;
    if (row.agent) await this.#sendAgent(project.machineId, row.agent, 0);
    else await this.#sendProject(project.machineId, project);
  }

  async #sendProject(machineId: string, project: Project): Promise<void> {
    const key = `${machineId}:${project.id}`;
    const value = JSON.stringify(project);
    if (this.#sent.get(key) === value) return;
    this.#sent.set(key, value);
    const status = await this.#put(machineId, runnerApiPaths.projectConfig(project.id), {
      project,
    });
    if (status !== 204) this.#sent.delete(key);
  }

  async #sendAgent(machineId: string, agentId: AgentId, attempt: number): Promise<void> {
    const agent = await this.#repos.agents.findById(agentId);
    if (!agent) return;
    const project = await this.#repos.projects.findById(agent.projectId);
    if (project?.machineId !== machineId) return;
    const key = `${machineId}:${agentId}`;
    const value = configOf(agent);
    if (this.#sent.get(key) === value) return;
    this.#sent.set(key, value);
    const status = await this.#put(machineId, runnerApiPaths.agentConfig(agentId), {
      agent,
      project,
    });
    if (status === 204) return;
    this.#sent.delete(key);
    const wait = RETRY_MS[attempt];
    // An offline machine gets everything in its snapshot when the link comes back.
    if (wait === undefined || this.#closed || !this.#machines.isOnline(machineId)) return;
    setTimeout(() => {
      this.#sendAgent(machineId, agentId, attempt + 1).catch(() => undefined);
    }, wait).unref();
  }

  /** The status of the machine's answer; 0 when the link is down or did not answer. */
  #put(machineId: string, path: string, body: unknown): Promise<number> {
    return new Promise((resolve) => {
      let stream;
      try {
        stream = this.#machines.request(machineId, {
          ':method': 'PUT',
          ':path': path,
          'content-type': 'application/json',
        });
      } catch {
        resolve(0);
        return;
      }
      if (!stream) {
        resolve(0);
        return;
      }
      let status = 0;
      const timer = setTimeout(() => {
        stream.close();
      }, PUSH_TIMEOUT_MS);
      stream.on('error', () => undefined);
      stream.on('response', (headers) => {
        status = headers[':status'] ?? 502;
      });
      stream.on('data', () => undefined);
      stream.on('close', () => {
        clearTimeout(timer);
        resolve(status);
      });
      stream.end(JSON.stringify(body));
    });
  }
}
