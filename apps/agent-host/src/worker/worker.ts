import { unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildRestoreContext, localIoDeps, NotFoundError } from '@modelboard/core';
import type {
  AccountDirectory,
  Clock,
  IoPorts,
  Repositories,
  TransactionRunner,
} from '@modelboard/core';
import {
  InternalConfigInput,
  InternalMessageInput,
  InternalPermissionInput,
  OPEN_SUBTASK_TOOL,
  PermissionRequestId,
  REMIND_BUSY_ABOVE_TOOL,
  WORKER_PROTOCOL_VERSION,
  WorkerHandoffInput,
  workerPaths,
  WorkerSlotInput,
  WorkerToolResult,
} from '@modelboard/shared';
import type {
  AgentId,
  WorkerHandoffReply,
  WorkerHello,
  WorkerLiveResponse,
  WorkerStreamMessage,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import {
  accepted,
  LinkError,
  listenOnSocket,
  parse,
  readJson,
  sendFailure,
  sendJson,
} from '../link/http.ts';
import type { AgentRuntime } from '../runtime/agent-runtime.ts';
import { AgentRecords } from '../sessions/agent-records.ts';
import { PermissionBroker } from '../sessions/permission-broker.ts';
import { AgentSessionFiles, SessionFileIndexes } from '../sessions/session-files.ts';
import { SessionManager } from '../sessions/session-manager.ts';
import { childProcessForker, makeTranscriptFork } from '../sessions/fork.ts';
import { TranscriptService } from '../sessions/transcript-service.ts';
import { accountConfigDirs } from '../sessions/transcripts.ts';
import { forwardedMcpServers } from '../tools/mcp.ts';
import { forwardedHostTools, MODELBOARD_PROMPT_NOTE } from '../tools/index.ts';
import { HostChannel } from './host-channel.ts';

const QUIET_CHECK_MS = 1_000;
/** The hub's host answers a task question at once; a turn end does not wait longer. */
const OPEN_SUBTASK_TIMEOUT_MS = 10_000;
/** Asked between tool calls of a running turn, which waits for the answer. */
const REMIND_BUSY_ABOVE_TIMEOUT_MS = 2_000;
/** A worker reads its own agent's files and the few it attaches; the host caches the rest. */
const WORKER_MAX_CACHED_BYTES = 32 * 1024 * 1024;

export interface WorkerDeps {
  agentId: AgentId;
  socketPath: string;
  /** Real path of the release this worker runs from, reported in the hello. */
  release: string;
  repos: Repositories;
  tx: TransactionRunner;
  /** This computer's ports; the agent's project is always on it. */
  io: IoPorts;
  runtime: AgentRuntime;
  accounts: AccountDirectory;
  clock: Clock;
  logger: Logger;
  idleTimeoutMs: number;
  defaultConfigDir: string;
  /** How long the worker stays up with nothing to do (no session, no turn) before it exits. */
  quietExitMs?: number;
  slotAnswerMs?: number;
  /** The machine's runner-mode file (see `HostChannel`); absent on the hub. */
  runnerModeFile?: string;
  /** Tests: the protocol version the hello reports, to stand in for a worker of an earlier release. */
  protocolVersion?: number;
}

/** One agent's worker, serving its socket. */
export interface RunningWorker {
  agentId: AgentId;
  /** Resolves once the worker stopped serving and its writes landed. */
  exited: Promise<void>;
  /** Ends the turn (with `notice` in the transcript), closes the session and exits. */
  shutdown: (notice: string) => Promise<void>;
}

const PERMISSION_ROUTE = /^\/worker\/permissions\/([^/]+)$/;
const TOOL_RESULT_ROUTE = /^\/worker\/tool-calls\/([^/]+)\/result$/;

/**
 * Runs one agent (design §11): its session manager with the agent's live SDK session, writing
 * entries and runtime fields itself, behind a unix socket the agent host connects to. Turn slots
 * and `open_agents` come from the host. Exits once the agent has been quiet for `quietExitMs`
 * (its session closed after the idle timeout, or the agent was stopped).
 */
export const startWorker = async (deps: WorkerDeps): Promise<RunningWorker> => {
  const { agentId, logger } = deps;
  const quietExitMs = deps.quietExitMs ?? 5_000;
  const channel = new HostChannel({
    logger,
    ...(deps.slotAnswerMs !== undefined && { slotAnswerMs: deps.slotAnswerMs }),
    ...(deps.runnerModeFile !== undefined && {
      outbox: {
        modeFile: deps.runnerModeFile,
        append: (signal) =>
          deps.repos.outbox.append({
            tbl: 'task_signal',
            op: 'signal',
            key: agentId,
            row: { agent_id: agentId, signal },
          }),
      },
    }),
  });
  const configDirs = (): Promise<string[]> =>
    accountConfigDirs(deps.accounts, deps.defaultConfigDir, logger);
  const indexes = new SessionFileIndexes(logger, WORKER_MAX_CACHED_BYTES);
  const files = new AgentSessionFiles(deps.repos, deps.clock, configDirs, logger, indexes);
  const records = new AgentRecords(deps.repos, channel, deps.clock, files, logger);
  // Only this worker's own agent has a live tail; attached agent windows are read from files.
  const transcripts = new TranscriptService({
    repos: deps.repos,
    tx: deps.tx,
    configDirs,
    liveTail: (id) => Promise.resolve(id === agentId ? records.liveEntries(id) : null),
    logger,
    indexes,
  });
  const forkTranscript = makeTranscriptFork({
    repos: deps.repos,
    tx: deps.tx,
    records,
    clock: deps.clock,
    configDirs,
    transcript: (id) => transcripts.listAll(id),
    forker: childProcessForker,
    logger,
  });
  const manager: SessionManager = new SessionManager({
    runtime: deps.runtime,
    records,
    broker: new PermissionBroker(records, logger),
    repos: deps.repos,
    transcripts,
    files,
    io: localIoDeps(deps.repos, deps.io).io,
    accounts: deps.accounts,
    slots: channel,
    clock: deps.clock,
    logger,
    idleTimeoutMs: deps.idleTimeoutMs,
    defaultConfigDir: deps.defaultConfigDir,
    systemPromptAppend: MODELBOARD_PROMPT_NOTE,
    toolsFor: (id) =>
      forwardedHostTools((name, args) => channel.callTool(name, args, manager.turnHops(id))),
    mcpFor: (id) =>
      forwardedMcpServers(
        (name, args, hops, timeoutMs) => channel.callTool(name, args, hops, timeoutMs),
        () => manager.turnHops(id),
      ),
    taskSignal: (_, signal) => {
      channel.sendTask(signal);
    },
    turnLimit: (_, resetsAt, account) => {
      channel.sendTurnLimit(resetsAt, account);
    },
    // A machine's database has no tasks: the hub's host answers.
    openSubtask: () =>
      channel.outboxMode
        ? channel
            .callTool(OPEN_SUBTASK_TOOL, {}, 0, OPEN_SUBTASK_TIMEOUT_MS)
            .then((outcome) =>
              outcome.isError === true || outcome.text === '' ? null : outcome.text,
            )
        : undefined,
    // The owner's settings are the hub's.
    remindBusyAbove: () =>
      channel.outboxMode
        ? channel
            .callTool(REMIND_BUSY_ABOVE_TOOL, {}, 0, REMIND_BUSY_ABOVE_TIMEOUT_MS)
            .then((outcome) =>
              outcome.isError === true || outcome.text === '' ? null : Number(outcome.text),
            )
        : undefined,
    forkTranscript,
    restoreContext: (agent) => buildRestoreContext(deps.repos, transcripts, agent),
  });
  // Counts left by an earlier worker count jobs and prompts of a session that is gone.
  const left = await records.get(agentId);
  if (left.backgroundJobs > 0 || left.waitingPrompts > 0) {
    await records.updateRuntime(agentId, () => ({
      backgroundJobs: 0,
      backgroundTasks: [],
      waitingPrompts: 0,
    }));
  }

  const streams = new Set<ServerResponse>();
  let inFlight = 0;
  let exiting = false;

  const hello = (): WorkerHello => ({
    protocolVersion: deps.protocolVersion ?? WORKER_PROTOCOL_VERSION,
    release: deps.release,
    agentId,
    pid: process.pid,
    status: manager.phase(agentId),
    slot: channel.slotState,
  });

  const openEvents = (req: IncomingMessage, res: ServerResponse): void => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' });
    const send = (message: WorkerStreamMessage): void => {
      res.write(`${JSON.stringify(message)}\n`);
    };
    send({ type: 'hello', hello: hello() });
    const unsubscribe = channel.subscribe({ send });
    streams.add(res);
    req.on('close', () => {
      unsubscribe();
      streams.delete(res);
    });
  };

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://worker').pathname;
    const method = req.method ?? 'GET';
    if (method === 'GET' && path === workerPaths.hello()) {
      sendJson(res, 200, hello());
      return;
    }
    if (method === 'GET' && path === workerPaths.events()) {
      openEvents(req, res);
      return;
    }
    if (method === 'GET' && path === workerPaths.live()) {
      const live: WorkerLiveResponse = { entries: records.liveEntries(agentId) };
      sendJson(res, 200, live);
      return;
    }
    if (method !== 'POST') throw new LinkError('not_found', `No route for ${method} ${path}`);
    if (path === workerPaths.slot()) {
      channel.answerSlot(parse(WorkerSlotInput, await readJson(req)).granted);
      accepted(res);
      return;
    }
    const toolResult = TOOL_RESULT_ROUTE.exec(path);
    if (toolResult) {
      const callId = decodeURIComponent(toolResult[1] ?? '');
      if (!channel.answerTool(callId, parse(WorkerToolResult, await readJson(req)))) {
        throw new NotFoundError('tool call', callId);
      }
      accepted(res);
      return;
    }
    const permission = PERMISSION_ROUTE.exec(path);
    if (permission) {
      const requestId = parse(PermissionRequestId, decodeURIComponent(permission[1] ?? ''));
      const input = parse(InternalPermissionInput, await readJson(req));
      const { fromAsk, answer, ...decision } = input;
      if (
        !manager.decidePermission(agentId, requestId, decision, fromAsk ? 'ask' : 'owner', answer)
      ) {
        throw new NotFoundError('permission request', requestId);
      }
      accepted(res);
      return;
    }
    switch (path) {
      case workerPaths.messages(): {
        const input = parse(InternalMessageInput, await readJson(req));
        if (exiting) throw new LinkError('host_unavailable', 'The agent worker is exiting');
        await manager.sendMessage(agentId, input);
        break;
      }
      case workerPaths.handoff(): {
        const input = parse(WorkerHandoffInput, await readJson(req));
        const queued = !exiting && (await manager.handoff(agentId, input));
        sendJson(res, 200, { queued } satisfies WorkerHandoffReply);
        return;
      }
      case workerPaths.interrupt():
        await manager.interrupt(agentId);
        break;
      case workerPaths.config():
        await manager.reloadConfig(agentId, parse(InternalConfigInput, await readJson(req)));
        break;
      case workerPaths.stop():
        await manager.stop(agentId);
        break;
      default:
        throw new LinkError('not_found', `No route for ${method} ${path}`);
    }
    accepted(res);
  };

  const server = createServer((req, res) => {
    inFlight++;
    res.on('close', () => {
      inFlight--;
    });
    route(req, res).catch((err: unknown) => {
      sendFailure(req, res, err, logger);
    });
  });
  // The event stream counts as in flight for as long as it is open; only requests count here.
  const busy = (): number => inFlight - streams.size;

  await listenOnSocket(server, deps.socketPath);
  logger.info({ socket: deps.socketPath, release: deps.release }, 'agent worker listening');

  let resolveExited!: () => void;
  const exited = new Promise<void>((resolve) => {
    resolveExited = resolve;
  });

  const exit = async (): Promise<void> => {
    clearInterval(watch);
    // Refuse new connections first, so the host starts a fresh worker for the next message.
    try {
      unlinkSync(deps.socketPath);
    } catch {
      // Already gone.
    }
    const closed = new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    for (const res of streams) res.end();
    server.closeIdleConnections();
    await channel.flush();
    await records.flush();
    await closed;
    logger.info('agent worker exited');
    resolveExited();
  };

  let quietSince: number | null = null;
  const watch = setInterval(
    () => {
      const quiet =
        !manager.isActive(agentId) &&
        busy() === 0 &&
        channel.pendingCalls === 0 &&
        channel.slotState === 'none';
      if (!quiet) {
        quietSince = null;
        return;
      }
      quietSince ??= Date.now();
      if (exiting || Date.now() - quietSince < quietExitMs) return;
      exiting = true;
      logger.debug('agent quiet; worker exits');
      void exit();
    },
    Math.min(QUIET_CHECK_MS, quietExitMs),
  );
  watch.unref();

  return {
    agentId,
    exited,
    shutdown: async (notice) => {
      if (exiting) return exited;
      exiting = true;
      await manager.shutdown(notice);
      await exit();
    },
  };
};
