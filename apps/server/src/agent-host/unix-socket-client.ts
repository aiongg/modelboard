import { request } from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import {
  ConflictError,
  InvalidInputError,
  NotFoundError,
  UnavailableError,
} from '@modelboard/core';
import {
  ApiErrorBody,
  CatchupRefreshResponse,
  FindEntryResponse,
  HostEvent,
  InternalHealthResponse,
  internalPaths,
  InternalSummarizeResponse,
  ListCommandsResponse,
  ListEntriesResponse,
  LiveAgentsResponse,
  ListModelsResponse,
  RewindAgentResponse,
  SSE_HEARTBEAT_MS,
  TranscriptRetentionResponse,
} from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  AgentEntryKind,
  AgentId,
  EntryId,
  InternalConfigInput,
  InternalMessageInput,
  InternalPermissionInput,
  InternalSummarizeInput,
  ModelOption,
  PermissionRequestId,
  RewindAgentInput,
  SlashCommand,
  TaskId,
  TranscriptEnd,
  TranscriptRetention,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { AgentHostClient } from './client.ts';
import { HostUnavailableError, MachineUnavailableError } from './client.ts';

const COMMAND_TIMEOUT_MS = 10_000;
/** The machines list waits for this answer. */
const HEALTH_TIMEOUT_MS = 2_000;
/** The host asks Claude Code for its models and commands, which can take a while. */
const LISTING_TIMEOUT_MS = 70_000;
/** A summary is one short model turn; the host gives up on it after 90 s. */
const SUMMARIZE_TIMEOUT_MS = 100_000;
/** A refresh answers once it has read the task's transcripts, which may be many. */
const CATCHUP_TIMEOUT_MS = 60_000;
/** A fork copies the original's session file in a child process. */
const FORK_TIMEOUT_MS = 60_000;
/** A rewind waits for the agent's worker to exit, then copies its session file. */
const REWIND_TIMEOUT_MS = 60_000;
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 10_000;
/** No byte (not even a heartbeat) for this long means the stream is dead. */
const STREAM_SILENCE_MS = 2 * SSE_HEARTBEAT_MS + 5_000;

export interface UnixSocketAgentHostClientOptions {
  socketPath: string;
  /** Offered by listModels while the host cannot be asked. */
  fallbackModels: readonly ModelOption[];
  logger: Logger;
  /** Called when the event stream comes back after a drop: events may have been missed. */
  onResync?: () => void;
}

interface Reply {
  status: number;
  body: unknown;
}

const readBody = async (res: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of res as AsyncIterable<Buffer>) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

/** Turns a host error reply into the error the api's handler maps to a status. */
const replyError = (path: string, reply: Reply): Error => {
  const parsed = ApiErrorBody.safeParse(reply.body);
  if (!parsed.success) return new Error(`Agent host answered ${String(reply.status)} to ${path}`);
  const { code, message, details } = parsed.data.error;
  switch (code) {
    case 'not_found': {
      const d = (details ?? {}) as { entity?: unknown; id?: unknown };
      return new NotFoundError(
        typeof d.entity === 'string' ? d.entity : 'resource',
        typeof d.id === 'string' ? d.id : path,
      );
    }
    case 'conflict':
      return new ConflictError('resource', path, message);
    case 'validation_failed':
      return new InvalidInputError(message);
    case 'host_unavailable':
      return new HostUnavailableError(message);
    case 'machine_unavailable':
      return new MachineUnavailableError(message);
    case 'unavailable':
      return new UnavailableError(message);
    default:
      return new Error(`Agent host: ${message}`);
  }
};

/**
 * The agent host over its unix socket. Commands fail with HostUnavailableError when the socket
 * is missing, refuses, or does not answer in time. Events arrive over one long-lived stream that
 * reconnects with backoff while anyone listens.
 */
export class UnixSocketAgentHostClient implements AgentHostClient {
  readonly #o: UnixSocketAgentHostClientOptions;
  readonly #listeners = new Set<(event: HostEvent) => void>();
  #stream: ClientRequest | null = null;
  #reconnectTimer: NodeJS.Timeout | null = null;
  #silenceTimer: NodeJS.Timeout | null = null;
  #backoffMs = RECONNECT_MIN_MS;
  #everConnected = false;
  #connected = false;
  #closed = false;

  constructor(options: UnixSocketAgentHostClientOptions) {
    this.#o = options;
  }

  sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void> {
    return this.#command(internalPaths.agentMessages(agentId), input);
  }

  interrupt(agentId: AgentId): Promise<void> {
    return this.#command(internalPaths.agentInterrupt(agentId));
  }

  decidePermission(
    agentId: AgentId,
    requestId: PermissionRequestId,
    input: InternalPermissionInput,
  ): Promise<void> {
    return this.#command(internalPaths.agentPermission(agentId, requestId), input);
  }

  reloadConfig(agentId: AgentId, input: InternalConfigInput): Promise<void> {
    return this.#command(internalPaths.agentConfig(agentId), input);
  }

  stop(agentId: AgentId): Promise<void> {
    return this.#command(internalPaths.agentStop(agentId));
  }

  taskEvent(event: HostEvent): Promise<void> {
    return this.#command(internalPaths.taskEvents(), event);
  }

  async forkTranscript(agentId: AgentId): Promise<void> {
    const path = internalPaths.agentFork(agentId);
    const reply = await this.#request('POST', path, {}, FORK_TIMEOUT_MS);
    if (reply.status < 200 || reply.status >= 300) throw replyError(path, reply);
  }

  async rewind(agentId: AgentId, input: RewindAgentInput): Promise<Agent> {
    const path = internalPaths.agentRewind(agentId);
    const reply = await this.#request('POST', path, input, REWIND_TIMEOUT_MS);
    if (reply.status !== 200) throw replyError(path, reply);
    return RewindAgentResponse.parse(reply.body).agent;
  }

  async listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]> {
    const path = internalPaths.agentEntries(agentId, after);
    const reply = await this.#request('GET', path);
    if (reply.status !== 200) throw replyError(path, reply);
    return ListEntriesResponse.parse(reply.body).entries;
  }

  async stepEntries(agentId: AgentId, toolUseId: string): Promise<AgentEntry[]> {
    const path = internalPaths.agentStepEntries(agentId, toolUseId);
    const reply = await this.#request('GET', path);
    if (reply.status !== 200) throw replyError(path, reply);
    return ListEntriesResponse.parse(reply.body).entries;
  }

  async findEntry(agentId: AgentId, entryId: EntryId): Promise<AgentEntry | null> {
    const path = internalPaths.agentEntry(agentId, entryId);
    const reply = await this.#request('GET', path);
    if (reply.status !== 200) throw replyError(path, reply);
    return FindEntryResponse.parse(reply.body).entry;
  }

  listFirst(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    return this.#transcriptEnd(agentId, 'first', limit, kinds);
  }

  listRecent(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    return this.#transcriptEnd(agentId, 'last', limit, kinds);
  }

  async #transcriptEnd(
    agentId: AgentId,
    end: TranscriptEnd,
    limit: number,
    kinds: readonly AgentEntryKind[] | undefined,
  ): Promise<AgentEntry[]> {
    const path = internalPaths.agentTranscriptEnd(agentId, end, {
      limit,
      ...(kinds !== undefined && { kinds: [...kinds] }),
    });
    const reply = await this.#request('GET', path);
    if (reply.status !== 200) throw replyError(path, reply);
    return ListEntriesResponse.parse(reply.body).entries;
  }

  async liveAgents(): Promise<AgentId[]> {
    const path = internalPaths.liveAgents();
    const reply = await this.#request('GET', path);
    if (reply.status !== 200) throw replyError(path, reply);
    return LiveAgentsResponse.parse(reply.body).agentIds;
  }

  async transcriptRetention(): Promise<TranscriptRetention[]> {
    const path = internalPaths.transcriptRetention();
    const reply = await this.#request('GET', path, undefined, LISTING_TIMEOUT_MS);
    if (reply.status !== 200) throw replyError(path, reply);
    return TranscriptRetentionResponse.parse(reply.body);
  }

  async listModels(): Promise<ModelOption[]> {
    try {
      const reply = await this.#request(
        'GET',
        internalPaths.models(),
        undefined,
        LISTING_TIMEOUT_MS,
      );
      if (reply.status === 200) return ListModelsResponse.parse(reply.body).models;
      this.#o.logger.warn({ status: reply.status }, 'agent host refused the model list');
    } catch (err) {
      if (!(err instanceof HostUnavailableError)) {
        this.#o.logger.warn({ err }, 'agent host model list unreadable');
      }
    }
    return [...this.#o.fallbackModels];
  }

  async listCommands(cwd: string, account: string | null): Promise<SlashCommand[]> {
    try {
      const reply = await this.#request(
        'GET',
        internalPaths.commands(cwd, account),
        undefined,
        LISTING_TIMEOUT_MS,
      );
      if (reply.status === 200) return ListCommandsResponse.parse(reply.body).commands;
      this.#o.logger.warn({ status: reply.status }, 'agent host refused the command list');
    } catch (err) {
      if (!(err instanceof HostUnavailableError)) {
        this.#o.logger.warn({ err }, 'agent host command list unreadable');
      }
    }
    return [];
  }

  async summarize(input: InternalSummarizeInput): Promise<InternalSummarizeResponse> {
    const path = internalPaths.summarize();
    const reply = await this.#request('POST', path, input, SUMMARIZE_TIMEOUT_MS);
    if (reply.status !== 200) throw replyError(path, reply);
    return InternalSummarizeResponse.parse(reply.body);
  }

  async catchupRefresh(taskId: TaskId): Promise<CatchupRefreshResponse> {
    const path = internalPaths.catchupRefresh(taskId);
    const reply = await this.#request('POST', path, {}, CATCHUP_TIMEOUT_MS);
    if (reply.status !== 200) throw replyError(path, reply);
    return CatchupRefreshResponse.parse(reply.body);
  }

  async health(): Promise<boolean> {
    try {
      return (await this.#request('GET', internalPaths.health())).status === 200;
    } catch {
      return false;
    }
  }

  async defaultMaxRunningAgents(): Promise<number | null> {
    try {
      const reply = await this.#request(
        'GET',
        internalPaths.health(),
        undefined,
        HEALTH_TIMEOUT_MS,
      );
      return InternalHealthResponse.parse(reply.body).defaultMaxRunningAgents ?? null;
    } catch {
      return null;
    }
  }

  subscribe(listener: (event: HostEvent) => void): () => void {
    this.#listeners.add(listener);
    if (!this.#stream && !this.#reconnectTimer) this.#connect();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#disconnect();
    };
  }

  close(): Promise<void> {
    this.#closed = true;
    this.#listeners.clear();
    this.#disconnect();
    return Promise.resolve();
  }

  async #command(path: string, body?: unknown): Promise<void> {
    const reply = await this.#request('POST', path, body ?? {});
    if (reply.status < 200 || reply.status >= 300) throw replyError(path, reply);
  }

  #request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = COMMAND_TIMEOUT_MS,
  ): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        {
          socketPath: this.#o.socketPath,
          path,
          method,
          timeout: timeoutMs,
          headers: payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {},
        },
        (res) => {
          readBody(res).then(
            (parsed) => {
              resolve({ status: res.statusCode ?? 500, body: parsed });
            },
            (err: unknown) => {
              reject(new HostUnavailableError('The agent host reply broke off', { cause: err }));
            },
          );
        },
      );
      req.on('timeout', () => {
        req.destroy(new HostUnavailableError('The agent host did not answer in time'));
      });
      req.on('error', (err) => {
        reject(
          err instanceof HostUnavailableError
            ? err
            : new HostUnavailableError(undefined, { cause: err }),
        );
      });
      req.end(payload);
    });
  }

  #connect(): void {
    this.#reconnectTimer = null;
    if (this.#closed || this.#listeners.size === 0) return;
    const req = request({ socketPath: this.#o.socketPath, path: internalPaths.events() });
    this.#stream = req;
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        req.destroy(new Error(`event stream answered ${String(res.statusCode)}`));
        return;
      }
      this.#backoffMs = RECONNECT_MIN_MS;
      const resync = this.#everConnected;
      this.#everConnected = true;
      this.#connected = true;
      this.#o.logger.info('agent host event stream connected');
      if (resync) this.#o.onResync?.();
      this.#watchSilence(req);
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', (chunk: string) => {
        this.#watchSilence(req);
        buffer += chunk;
        let end = buffer.indexOf('\n\n');
        while (end >= 0) {
          this.#dispatch(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
          end = buffer.indexOf('\n\n');
        }
      });
      res.on('close', () => {
        this.#dropped(req);
      });
    });
    req.on('error', () => {
      this.#dropped(req);
    });
    req.end();
  }

  #dispatch(block: string): void {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (data === '') return;
    let parsed;
    try {
      parsed = HostEvent.safeParse(JSON.parse(data));
    } catch {
      parsed = undefined;
    }
    if (!parsed?.success) {
      this.#o.logger.warn('agent host sent an unreadable event');
      return;
    }
    for (const listener of this.#listeners) listener(parsed.data);
  }

  #watchSilence(req: ClientRequest): void {
    if (this.#silenceTimer) clearTimeout(this.#silenceTimer);
    this.#silenceTimer = setTimeout(() => {
      req.destroy(new Error('event stream went silent'));
    }, STREAM_SILENCE_MS);
    this.#silenceTimer.unref();
  }

  #dropped(req: ClientRequest): void {
    if (this.#stream !== req) return;
    this.#stream = null;
    if (this.#silenceTimer) clearTimeout(this.#silenceTimer);
    this.#silenceTimer = null;
    if (this.#connected) this.#o.logger.warn('agent host event stream dropped');
    this.#connected = false;
    if (this.#closed || this.#listeners.size === 0) return;
    this.#reconnectTimer = setTimeout(() => {
      this.#connect();
    }, this.#backoffMs);
    this.#reconnectTimer.unref();
    this.#backoffMs = Math.min(this.#backoffMs * 2, RECONNECT_MAX_MS);
  }

  #disconnect(): void {
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
    const stream = this.#stream;
    this.#stream = null;
    if (this.#silenceTimer) clearTimeout(this.#silenceTimer);
    this.#silenceTimer = null;
    this.#connected = false;
    stream?.destroy();
  }
}
