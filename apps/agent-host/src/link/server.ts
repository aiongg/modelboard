import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { NotFoundError } from '@modelboard/core';
import type { TranscriptReader } from '@modelboard/core';
import {
  AccountRef,
  AgentId,
  EntryId,
  HostEvent,
  internalPaths,
  InternalConfigInput,
  InternalMessageInput,
  InternalPermissionInput,
  InternalSummarizeInput,
  ListEntriesQuery,
  PermissionRequestId,
  RewindAgentInput,
  SSE_HEARTBEAT_MS,
  TaskId,
  TranscriptEnd,
  TranscriptEndQuery,
} from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  CatchupRefreshResponse,
  FindEntryResponse,
  InternalHealthResponse,
  InternalSummarizeResponse,
  LiveAgentsResponse,
  ListCommandsResponse,
  ListEntriesResponse,
  ListModelsResponse,
  ModelOption,
  PreRunnerWorkersResponse,
  RewindAgentResponse,
  SlashCommand,
  TranscriptRetention,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type { HostEventBus } from './event-bus.ts';
import { accepted, LinkError, parse, readJson, sendFailure, sendJson } from './http.ts';

export { listenOnSocket } from './http.ts';

/** What the internal link asks of the agent host. */
export interface LinkCommands {
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
  interrupt: (agentId: AgentId) => Promise<void>;
  decidePermission: (
    agentId: AgentId,
    requestId: PermissionRequestId,
    input: InternalPermissionInput,
  ) => Promise<boolean>;
  reloadConfig: (agentId: AgentId, input: InternalConfigInput) => Promise<void>;
  stop: (agentId: AgentId) => Promise<void>;
}

export interface LinkServerDeps {
  commands: LinkCommands;
  /** The host's `MAX_RUNNING_AGENTS`. */
  defaultMaxRunningAgents?: number;
  models: () => Promise<ModelOption[]>;
  transcriptRetention: () => Promise<TranscriptRetention[]>;
  slashCommands: (cwd: string, account: string | null) => Promise<SlashCommand[]>;
  /** One short model turn with no tools and no saved session. */
  summarize: (input: InternalSummarizeInput) => Promise<InternalSummarizeResponse>;
  /** The agent's transcript entries with seq above `after`, one page. */
  entries: (agentId: AgentId, after: number) => Promise<AgentEntry[]>;
  /** The transcript's first and last entries, and sub-agent runs' entries. */
  transcripts: TranscriptReader;
  /** Starts a refresh of the task's catch-up (`internalPaths.catchupRefresh`). */
  catchupRefresh: (taskId: TaskId) => Promise<CatchupRefreshResponse>;
  /** Puts a fork's conversation in place (`internalPaths.agentFork`). */
  forkTranscript: (agentId: AgentId) => Promise<void>;
  /** Rewinds a chat to one of the owner's messages (`internalPaths.agentRewind`). */
  rewind: (agentId: AgentId, input: RewindAgentInput) => Promise<Agent>;
  /** An event the api's own writes produced (`internalPaths.taskEvents`). */
  taskEvent?: (event: HostEvent) => void;
  /**
   * Restarts this host (`internalPaths.restart`), called after the 202 went out; absent when it
   * cannot restart itself.
   */
  restart?: () => void;
  /** Agents whose process runs (`internalPaths.liveAgents`). */
  liveAgents?: () => AgentId[];
  /** Workers of releases from before the runner protocol (`internalPaths.preRunnerWorkers`). */
  preRunnerWorkers?: (stopIdle: boolean) => Promise<PreRunnerWorkersResponse>;
  /** Routes for the hub's host, in runner mode (`runnerRoutes`); true when it answered. */
  runner?: (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;
  bus: HostEventBus;
  logger: Logger;
  heartbeatMs?: number;
}

const REWIND_ROUTE = /^\/internal\/agents\/([^/]+)\/rewind$/;
const AGENT_ROUTE = /^\/internal\/agents\/([^/]+)\/(messages|interrupt|config|stop|fork)$/;
const ENTRY_ROUTE = /^\/internal\/agents\/([^/]+)\/entry\/([^/]+)$/;
const ENTRIES_ROUTE = /^\/internal\/agents\/([^/]+)\/entries$/;
const STEP_ROUTE = /^\/internal\/agents\/([^/]+)\/steps\/([^/]+)$/;
const TRANSCRIPT_END_ROUTE = /^\/internal\/agents\/([^/]+)\/entries\/([^/]+)$/;
const PERMISSION_ROUTE = /^\/internal\/agents\/([^/]+)\/permissions\/([^/]+)$/;
const CATCHUP_ROUTE = /^\/internal\/tasks\/([^/]+)\/catchup\/refresh$/;

/**
 * The internal link's HTTP server (routes in design §7). Only the api calls it, over a unix
 * socket that only the owner can open.
 */
export interface LinkServer {
  server: Server;
  /** Ends every open event stream and opens no more, so the server can close. */
  endStreams: () => void;
}

export const createLinkServer = (deps: LinkServerDeps): LinkServer => {
  const { commands, bus, logger } = deps;
  const heartbeatMs = deps.heartbeatMs ?? SSE_HEARTBEAT_MS;
  const streams = new Set<ServerResponse>();
  let ending = false;

  const openEvents = (req: IncomingMessage, res: ServerResponse): void => {
    if (ending) {
      res.writeHead(503).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    const unsubscribe = bus.subscribe((event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });
    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, heartbeatMs);
    streams.add(res);
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(res);
    });
  };

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://agent-host');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    if (path.startsWith('/runner/') && deps.runner && (await deps.runner(req, res, url))) return;
    if (method === 'POST' && path === internalPaths.restart()) {
      const restart = deps.restart;
      if (!restart) {
        throw new LinkError('conflict', 'This agent host cannot restart itself');
        return;
      }
      res.on('finish', restart);
      accepted(res);
      return;
    }
    const preRunner = path === internalPaths.preRunnerWorkers();
    if (
      deps.preRunnerWorkers &&
      ((method === 'GET' && preRunner) ||
        (method === 'POST' && path === internalPaths.stopPreRunnerWorkers()))
    ) {
      sendJson(res, 200, await deps.preRunnerWorkers(!preRunner));
      return;
    }
    if (method === 'GET' && path === internalPaths.liveAgents() && deps.liveAgents) {
      const body: LiveAgentsResponse = { agentIds: deps.liveAgents() };
      sendJson(res, 200, body);
      return;
    }
    if (method === 'GET' && path === '/internal/health') {
      const { defaultMaxRunningAgents } = deps;
      const body: InternalHealthResponse = {
        status: 'ok',
        ...(defaultMaxRunningAgents !== undefined && { defaultMaxRunningAgents }),
      };
      sendJson(res, 200, body);
      return;
    }
    if (method === 'GET' && path === '/internal/transcript-retention') {
      sendJson(res, 200, await deps.transcriptRetention());
      return;
    }
    if (method === 'GET' && path === '/internal/models') {
      const body: ListModelsResponse = { models: await deps.models() };
      sendJson(res, 200, body);
      return;
    }
    if (method === 'GET' && path === '/internal/commands') {
      const cwd = url.searchParams.get('cwd');
      if (cwd === null) throw new LinkError('validation_failed', 'cwd is required');
      const account = url.searchParams.get('account');
      const body: ListCommandsResponse = {
        commands: await deps.slashCommands(
          cwd,
          account === null ? null : parse(AccountRef, account),
        ),
      };
      sendJson(res, 200, body);
      return;
    }
    if (method === 'POST' && path === '/internal/summarize') {
      const body = await deps.summarize(parse(InternalSummarizeInput, await readJson(req)));
      sendJson(res, 200, body);
      return;
    }
    if (method === 'POST' && path === internalPaths.taskEvents()) {
      deps.taskEvent?.(parse(HostEvent, await readJson(req)));
      accepted(res);
      return;
    }
    const catchup = CATCHUP_ROUTE.exec(path);
    if (method === 'POST' && catchup) {
      sendJson(res, 200, await deps.catchupRefresh(parse(TaskId, catchup[1])));
      return;
    }
    if (method === 'GET' && path === '/internal/events') {
      openEvents(req, res);
      return;
    }
    const entries = ENTRIES_ROUTE.exec(path);
    if (method === 'GET' && entries) {
      const agentId = parse(AgentId, entries[1]);
      const { after } = parse(ListEntriesQuery, Object.fromEntries(url.searchParams));
      const body: ListEntriesResponse = { entries: await deps.entries(agentId, after) };
      sendJson(res, 200, body);
      return;
    }
    const step = STEP_ROUTE.exec(path);
    if (method === 'GET' && step) {
      const agentId = parse(AgentId, step[1]);
      const toolUseId = decodeURIComponent(step[2] ?? '');
      const body: ListEntriesResponse = {
        entries: await deps.transcripts.stepEntries(agentId, toolUseId),
      };
      sendJson(res, 200, body);
      return;
    }
    const entry = ENTRY_ROUTE.exec(path);
    if (method === 'GET' && entry) {
      const agentId = parse(AgentId, entry[1]);
      const entryId = parse(EntryId, decodeURIComponent(entry[2] ?? ''));
      const body: FindEntryResponse = {
        entry: await deps.transcripts.findEntry(agentId, entryId),
      };
      sendJson(res, 200, body);
      return;
    }
    const transcriptEnd = TRANSCRIPT_END_ROUTE.exec(path);
    if (method === 'GET' && transcriptEnd) {
      const agentId = parse(AgentId, transcriptEnd[1]);
      const end = parse(TranscriptEnd, transcriptEnd[2]);
      const { limit, kinds } = parse(TranscriptEndQuery, Object.fromEntries(url.searchParams));
      const { transcripts } = deps;
      const body: ListEntriesResponse = {
        entries:
          end === 'first'
            ? await transcripts.listFirst(agentId, limit, kinds)
            : await transcripts.listRecent(agentId, limit, kinds),
      };
      sendJson(res, 200, body);
      return;
    }
    const permission = PERMISSION_ROUTE.exec(path);
    if (method === 'POST' && permission) {
      const agentId = parse(AgentId, permission[1]);
      const requestId = parse(PermissionRequestId, decodeURIComponent(permission[2] ?? ''));
      const input = parse(InternalPermissionInput, await readJson(req));
      if (!(await commands.decidePermission(agentId, requestId, input))) {
        throw new NotFoundError('permission request', requestId);
      }
      accepted(res);
      return;
    }
    const rewind = REWIND_ROUTE.exec(path);
    if (method === 'POST' && rewind) {
      const agentId = parse(AgentId, rewind[1]);
      const agent = await deps.rewind(agentId, parse(RewindAgentInput, await readJson(req)));
      sendJson(res, 200, { agent } satisfies RewindAgentResponse);
      return;
    }
    const agentRoute = AGENT_ROUTE.exec(path);
    if (method === 'POST' && agentRoute) {
      const agentId = parse(AgentId, agentRoute[1]);
      switch (agentRoute[2]) {
        case 'messages':
          await commands.sendMessage(agentId, parse(InternalMessageInput, await readJson(req)));
          break;
        case 'interrupt':
          await commands.interrupt(agentId);
          break;
        case 'config':
          await commands.reloadConfig(agentId, parse(InternalConfigInput, await readJson(req)));
          break;
        case 'fork':
          await deps.forkTranscript(agentId);
          break;
        default:
          await commands.stop(agentId);
      }
      accepted(res);
      return;
    }
    throw new LinkError('not_found', `No route for ${method} ${path}`);
  };

  const server = createServer((req, res) => {
    // Clients reuse open connections, also after `close`, which waits for each of them.
    if (ending) res.setHeader('Connection', 'close');
    route(req, res).catch((err: unknown) => {
      sendFailure(req, res, err, logger);
    });
  });
  return {
    server,
    endStreams: () => {
      ending = true;
      for (const res of streams) res.end();
    },
  };
};
