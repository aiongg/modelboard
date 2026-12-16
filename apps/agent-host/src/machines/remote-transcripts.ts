import type { Repositories, TranscriptReader } from '@modelboard/core';
import { FindEntryResponse, internalPaths, ListEntriesResponse } from '@modelboard/shared';
import type { AgentEntry, AgentEntryKind, AgentId, EntryId } from '@modelboard/shared';
import { workerRequest } from '../supervisor/worker-client.ts';
import { failure } from './remote-workers.ts';
import type { RemoteWorkers } from './remote-workers.ts';

/** A transcript is read from session files, which can take longer than a command. */
const READ_TIMEOUT_MS = 30_000;

/** What the hub's host reads of a transcript: this computer's service, or a machine's. */
export interface LocalTranscripts extends TranscriptReader {
  listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]>;
}

/**
 * The transcripts of every agent as one reader. A transcript lives where the agent's session
 * files are: an agent of a machine's project is read over that machine's link, through the
 * machine's host (the same `/internal/agents/...` routes, which it serves for its own agents);
 * any other agent from this computer. A machine that is offline gives `machine_unavailable`.
 */
export class RoutingTranscripts implements LocalTranscripts {
  readonly #local: LocalTranscripts;
  readonly #remote: RemoteWorkers;
  readonly #repos: Pick<Repositories, 'agents'>;

  constructor(local: LocalTranscripts, remote: RemoteWorkers, repos: Pick<Repositories, 'agents'>) {
    this.#local = local;
    this.#remote = remote;
    this.#repos = repos;
  }

  async #machineOf(agentId: AgentId): Promise<string | null> {
    return (await this.#repos.agents.machineOf([agentId])).get(agentId) ?? null;
  }

  async #entries(machineId: string, path: string): Promise<AgentEntry[]> {
    const reply = await workerRequest(
      this.#remote.hostEndpoint(machineId),
      'GET',
      path,
      undefined,
      READ_TIMEOUT_MS,
    );
    if (reply.status !== 200) throw failure(reply, path);
    return ListEntriesResponse.parse(reply.body).entries;
  }

  async listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]> {
    const machineId = await this.#machineOf(agentId);
    return machineId === null
      ? this.#local.listEntries(agentId, after)
      : this.#entries(machineId, internalPaths.agentEntries(agentId, after));
  }

  async listFirst(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    const machineId = await this.#machineOf(agentId);
    return machineId === null
      ? this.#local.listFirst(agentId, limit, kinds)
      : this.#entries(
          machineId,
          internalPaths.agentTranscriptEnd(agentId, 'first', {
            limit,
            ...(kinds && { kinds: [...kinds] }),
          }),
        );
  }

  async listRecent(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    const machineId = await this.#machineOf(agentId);
    return machineId === null
      ? this.#local.listRecent(agentId, limit, kinds)
      : this.#entries(
          machineId,
          internalPaths.agentTranscriptEnd(agentId, 'last', {
            limit,
            ...(kinds && { kinds: [...kinds] }),
          }),
        );
  }

  async stepEntries(agentId: AgentId, toolUseId: string): Promise<AgentEntry[]> {
    const machineId = await this.#machineOf(agentId);
    return machineId === null
      ? this.#local.stepEntries(agentId, toolUseId)
      : this.#entries(machineId, internalPaths.agentStepEntries(agentId, toolUseId));
  }

  async findEntry(agentId: AgentId, entryId: EntryId): Promise<AgentEntry | null> {
    const machineId = await this.#machineOf(agentId);
    if (machineId === null) return this.#local.findEntry(agentId, entryId);
    const path = internalPaths.agentEntry(agentId, entryId);
    const reply = await workerRequest(
      this.#remote.hostEndpoint(machineId),
      'GET',
      path,
      undefined,
      READ_TIMEOUT_MS,
    );
    if (reply.status !== 200) throw failure(reply, path);
    return FindEntryResponse.parse(reply.body).entry;
  }
}
