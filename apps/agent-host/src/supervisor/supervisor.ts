import { chmodSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundError } from '@modelboard/core';
import type {
  AgentUseCases,
  BoardOperations,
  Clock,
  Repositories,
  SpawnAgents,
  TaskSessionUseCases,
  TaskUseCases,
} from '@modelboard/core';
import {
  AGENT_MESSAGES_PROTOCOL,
  OWNER_QUOTES_PROTOCOL,
  AgentId,
  configChange,
  RUNNER_SIGNALS_PROTOCOL,
  TASK_SESSIONS_PROTOCOL,
  MCP_CALL_TOOL,
  MCP_TOOLS_TOOL,
  McpCallArgs,
  OPEN_SUBTASK_TOOL,
  REMIND_BUSY_ABOVE_TOOL,
  QUESTION_ANSWERS_PROTOCOL,
  WORKER_PROTOCOL_VERSION,
  MESSAGE_CONFIG_PROTOCOL,
  WorkerHandoffReply,
  WorkerLiveResponse,
  workerPaths,
} from '@modelboard/shared';
import type { McpProxy } from '../mcp/proxy.ts';
import { nextProvisionalSeq } from '../sessions/transcript-merge.ts';
import type {
  AccountRef,
  AgentEntry,
  InternalPermissionInput,
  InternalConfigInput,
  InternalMessageInput,
  MessageSource,
  PermissionRequestId,
  WorkerHandoffInput,
  WorkerHello,
  WorkerSlotState,
  WorkerStreamMessage,
  ProjectEvent,
  ProjectId,
  Agent,
  ModelOption,
  Task,
  TaskId,
  Timestamp,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import { RunConfigChanges } from './run-config.ts';
import type { RunConfigPatch } from './run-config.ts';
import type { BrokerNames } from './broker-names.ts';
import type { HostEventBus } from '../link/event-bus.ts';
import { LinkError } from '../link/http.ts';
import type { LinkCommands } from '../link/server.ts';
import type { ToolOutcome } from '../runtime/agent-runtime.ts';
import type { AgentRecords } from '../sessions/agent-records.ts';
import { recoverAgents } from '../sessions/recovery.ts';
import { hostTools } from '../tools/index.ts';
import { scopeRefusal } from '../tools/scope.ts';
import type { AllowAgents } from '../tools/scope.ts';
import { PROMPT_TOO_LONG_TEXT } from '../sessions/turn-protocol.ts';
import { startTaskSession } from '../tools/task-binding.ts';
import type { HandoffHook, SessionOptions } from '../tools/task-binding.ts';
import type { PeerDirectory } from '../tools/peer.ts';
import type { WorkerLauncher } from './launcher.ts';
import type { MachineSlots, SlotScheduler } from './slot-scheduler.ts';
import type { TaskSessions } from './task-sessions.ts';
import type { RemoteWorkers } from '../machines/remote-workers.ts';
import {
  localEndpoint,
  openWorkerStream,
  WorkerGoneError,
  workerRequest,
} from './worker-client.ts';
import type { WorkerEndpoint, WorkerReply } from './worker-client.ts';
import { openSubtaskKey } from '../sessions/open-subtask.ts';

const SOCKET_FILE = /^([0-9a-f-]{36})\.sock$/;
/** Pause before checking whether a worker whose stream ended is still there. */
const LOST_CHECK_MS = 300;
/** A stopped worker exits once quiet for a few seconds (`quietExitMs`). */
const STOP_WAIT_MS = 30_000;
const STOP_POLL_MS = 100;
/** A transcript read waits this long for a worker's live tail, then goes without it. */
const LIVE_TAIL_TIMEOUT_MS = 2_000;
/** A message an agent sent with `agent_send`, here or on another machine. */
const isAgentSend = (source: MessageSource): boolean =>
  source !== 'user' && ('peer' in source || source.agentSend === true);

/** A message relaying one the owner typed (`owner_quote_send`). */
const hasOwnerQuote = (source: MessageSource): boolean =>
  source !== 'user' && !('peer' in source) && source.ownerQuote !== undefined;

/** The first protocol version whose workers keep a live tail. */
const LIVE_TAIL_PROTOCOL = 2;

/** No worker that reads session files publishes a seq this low. */
const ROW_SEQ_LIMIT = 2 ** 32;

/**
 * A worker of an earlier release numbers its entries by database row, which would sort them
 * above the whole transcript: give them a provisional seq, from the creation time so that an
 * update keeps its place.
 */
const placeEntry = (event: ProjectEvent): ProjectEvent => {
  if (event.type !== 'agent.entry' || event.entry.seq >= ROW_SEQ_LIMIT) return event;
  const seq = nextProvisionalSeq(0, Date.parse(event.entry.createdAt));
  return { ...event, entry: { ...event.entry, seq } };
};

export interface SupervisorDeps {
  launcher: WorkerLauncher;
  /** Where workers put their sockets, `<agentId>.sock`. */
  socketsDir: string;
  repos: Repositories;
  /** The host's own writes (recovery, launch failures), published on `bus`. */
  records: AgentRecords;
  bus: HostEventBus;
  spawnAgents: SpawnAgents;
  board: BoardOperations;
  tasks: TaskUseCases;
  taskSessions: TaskSessionUseCases;
  clock: Clock;
  /** What a session's `handoff` call starts; until it is wired, the call is only recorded. */
  onHandoff?: HandoffHook;
  /** What the agent tools that reach other agents read. */
  peers: PeerDirectory;
  /** Writes an agent's model and effort (`task_update`). */
  agents: Pick<AgentUseCases, 'updateAgent'>;
  /** The models offered on the computer that runs a project's agents: null, this one. */
  models: (machineId: string | null) => Promise<ModelOption[]>;
  scheduler: SlotScheduler;
  /** Turn slots of the runner-mode machines' agents, one scheduler per machine. */
  machineSlots?: MachineSlots;
  /** Records what workers report about sessions on tasks. */
  taskRuntime?: TaskSessions;
  logger: Logger;
  /** Runs before a new worker is started for the agent; a failure is logged and ignored. */
  beforeStart?: (agentId: AgentId) => Promise<void>;
  /**
   * Runs before a message goes to the agent (the automatic account's move); a failure is logged
   * and the message goes on.
   */
  beforeTurn?: (agentId: AgentId) => Promise<void>;
  /** Keeps a message for the chat that continues an agent's full one (`HandoffGuard.hold`). */
  holdMessage?: (agentId: AgentId, input: InternalMessageInput) => Promise<boolean>;
  /** A turn of the agent failed because the conversation no longer fits the model's window. */
  onRanOut?: (agentId: AgentId) => void;
  /** The owner stops the agent's turn. */
  onOwnerStop?: (agentId: AgentId) => void;
  /** A turn of the agent stopped at its account's usage limit; a failure is logged. */
  onTurnLimit?: (
    agentId: AgentId,
    resetsAt: Timestamp | null,
    /** The account the turn ran on; undefined from a worker that does not say. */
    ranOn?: AccountRef | null,
  ) => Promise<void>;
  /** How long a new worker may take to answer on its socket. */
  startTimeoutMs?: number;
  helloTimeoutMs?: number;
  /**
   * The workers of runner-mode machines. Without it, every agent's worker runs on this computer.
   * A machine's agents are the ones whose project has a `machineId`.
   */
  remote?: RemoteWorkers;
  /** Whether a machine's agents may reach agents elsewhere; without it they may. */
  allowAgents?: AllowAgents;
  /** The MCP servers agents on this computer may use; without it agents have none. */
  mcp?: McpProxy;
  /** Names the workers' units for the box daemon; local workers only. */
  brokerNames?: BrokerNames;
}

/** The host's connection to one live worker. */
interface WorkerLink {
  agentId: AgentId;
  endpoint: WorkerEndpoint;
  /** The machine the worker runs on; null for this computer. */
  machineId: string | null;
  hello: WorkerHello;
  close: () => void;
}

/** The agent's worker could not be started. */
export class WorkerStartError extends LinkError {
  constructor(message: string) {
    super('host_unavailable', message);
  }
}

/**
 * What a worker answered to a handoff request: `unavailable` when it could not be started or
 * runs a release without handoffs.
 */
export type HandoffAnswer = 'queued' | 'declined' | 'unavailable';

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The agent host's side of the workers (design §11): starts a worker when an agent gets a message,
 * forwards the link's commands to it, passes its events on to the api, hands out turn slots, and
 * runs its board tools (`open_agents`, `board_*`). Closing the supervisor leaves the workers
 * running; the next host adopts them from their sockets.
 */
export class WorkerSupervisor implements LinkCommands {
  readonly #d: SupervisorDeps;
  readonly #links = new Map<AgentId, WorkerLink>();
  readonly #starting = new Map<AgentId, Promise<WorkerLink>>();
  /** Per worker of an earlier release, its agent events in order while their task fields load. */
  readonly #filling = new Map<AgentId, Promise<void>>();
  #closed = false;
  readonly #runConfig: RunConfigChanges;

  constructor(deps: SupervisorDeps) {
    this.#d = deps;
    this.#runConfig = new RunConfigChanges({
      ...deps,
      reloadConfig: (agentId, input) => this.reloadConfig(agentId, input),
    });
  }

  /** The protocol version of the agent's connected worker; null when it has none. */
  workerProtocol(agentId: AgentId): number | null {
    return this.#links.get(agentId)?.hello.protocolVersion ?? null;
  }

  /** Agents with a connected worker. */
  get live(): AgentId[] {
    return [...this.#links.keys()];
  }

  /**
   * Connected workers of releases from before the runner protocol, which read asks and tasks
   * from this computer's database and so cannot keep running once it moves. With `stopIdle`,
   * idle ones are stopped; the next message starts the agent on the current release.
   */
  async preRunnerWorkers(stopIdle: boolean): Promise<{ idle: AgentId[]; busy: AgentId[] }> {
    const idle: AgentId[] = [];
    const busy: AgentId[] = [];
    for (const [agentId, link] of this.#links) {
      if (link.hello.protocolVersion >= RUNNER_SIGNALS_PROTOCOL) continue;
      const agent = await this.#d.repos.agents.findById(agentId);
      (agent?.status === 'idle' ? idle : busy).push(agentId);
    }
    if (stopIdle) {
      await Promise.all(
        idle.map((agentId) =>
          this.stop(agentId).catch((err: unknown) => {
            this.#d.logger.warn({ agentId, err }, 'stopping an earlier release’s worker failed');
          }),
        ),
      );
    }
    return { idle, busy };
  }

  /**
   * Adopts every worker that answers on its socket, removes sockets nobody answers on, then resets
   * agents a previous host or worker left mid-turn and that have no worker now.
   */
  async start(): Promise<{ adopted: number; recovered: number }> {
    const { socketsDir, logger } = this.#d;
    mkdirSync(socketsDir, { recursive: true, mode: 0o700 });
    chmodSync(socketsDir, 0o700);
    for (const name of readdirSync(socketsDir)) {
      const match = SOCKET_FILE.exec(name);
      const parsed = AgentId.safeParse(match?.[1]);
      if (!parsed.success) continue;
      try {
        await this.#connect(parsed.data);
      } catch {
        logger.info({ agentId: parsed.data }, 'removing a stale worker socket');
        try {
          unlinkSync(join(socketsDir, name));
        } catch {
          // Gone already.
        }
      }
    }
    const recovered = await recoverAgents(
      this.#d.repos,
      this.#d.records,
      'Interrupted: agent host restarted.',
      { skip: new Set(this.#links.keys()), localOnly: true },
    );
    for (const { agent, deniedRequests } of recovered) {
      void this.#d.taskRuntime?.processDied(agent.id, deniedRequests);
    }
    // Workers replay what they could not send while no host listened; this catches up on the rest.
    void this.#d.taskRuntime?.reconcile();
    return { adopted: this.#links.size, recovered: recovered.length };
  }

  /** Whether the host holds a connection to the agent's worker. */
  hasLink(agentId: AgentId): boolean {
    return this.#links.has(agentId);
  }

  /**
   * Connects to the workers a runner-mode machine runs, after its link came up. Workers the host
   * is connected to already stay as they are.
   */
  async adoptMachine(machineId: string): Promise<number> {
    const { remote, logger } = this.#d;
    if (!remote) return 0;
    let adopted = 0;
    for (const { agentId } of await remote.list(machineId)) {
      if (this.#links.has(agentId) || this.#starting.has(agentId)) continue;
      try {
        await this.#connect(agentId, remote.workerEndpoint(machineId, agentId), machineId);
        adopted += 1;
      } catch (err) {
        logger.warn({ err, agentId, machineId }, 'adopting a machine’s worker failed');
      }
    }
    return adopted;
  }

  /** Disconnects from the workers without stopping them. */
  close(): void {
    this.#closed = true;
    this.#runConfig.close();
    for (const link of this.#links.values()) link.close();
    this.#links.clear();
    this.#d.scheduler.close();
    this.#d.machineSlots?.close();
  }

  /** The release of the agent's connected worker; null when it has none. */
  workerRelease(agentId: AgentId): string | null {
    return this.#links.get(agentId)?.hello.release ?? null;
  }

  async sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void> {
    await this.#requireAgent(agentId);
    if (await this.#d.holdMessage?.(agentId, input)) return;
    await this.deliver(agentId, input);
  }

  /**
   * Sends the message to the agent's worker, however large the agent's context is. `notify`: a
   * worker that will not start leaves a notice in the transcript.
   */
  async deliver(agentId: AgentId, input: InternalMessageInput, notify = true): Promise<void> {
    await this.#d.beforeTurn?.(agentId).catch((err: unknown) => {
      this.#d.logger.error({ err, agentId }, 'preparing the turn failed');
    });
    const agent = await this.#d.repos.agents.findById(agentId);
    if (agent?.freshStart && agent.context !== null && input.handoff !== true) {
      // This turn starts a new conversation: the size is that of the one it leaves.
      await this.#d.repos.agents.updateContext(agentId, { ...agent.context, usedTokens: 0 });
    }
    for (let attempt = 1; ; attempt++) {
      const link = await this.#ensureWorker(agentId, notify);
      if (isAgentSend(input.source) && link.hello.protocolVersion < AGENT_MESSAGES_PROTOCOL) {
        throw new LinkError(
          'unavailable',
          'that agent is still running an older version of Modelboard, which cannot take ' +
            'messages from other agents; try again after it has been idle for a while',
        );
      }
      if (hasOwnerQuote(input.source) && link.hello.protocolVersion < OWNER_QUOTES_PROTOCOL) {
        throw new LinkError(
          'unavailable',
          'that agent is still running an older version of Modelboard, which cannot take the ' +
            'owner’s relayed messages; try again after it has been idle for a while, or ask the ' +
            'owner to answer in its chat',
        );
      }
      try {
        // Workers of earlier releases ignore a message's config: they apply it at once.
        if (input.config && link.hello.protocolVersion < MESSAGE_CONFIG_PROTOCOL) {
          await this.#command(link, workerPaths.config(), input.config);
        }
        // Workers of earlier releases take an agent's message into the running turn only so.
        await this.#command(link, workerPaths.messages(), {
          ...(await this.#withSenderTitle(link, input)),
          ...(await this.#attachedItems(link, agentId, input)),
          midTurn: true,
        });
        return;
      } catch (err) {
        // The worker was exiting after going quiet: start a new one.
        if (!(err instanceof WorkerGoneError) || attempt >= 3) throw err;
        this.#forget(link);
        await delay(200 * attempt);
      }
    }
  }

  /**
   * A worker on a machine has no row for the agent that sent the message; the hub's title goes
   * along with the source, for the worker to quote.
   */
  async #withSenderTitle(
    link: WorkerLink,
    input: InternalMessageInput,
  ): Promise<InternalMessageInput> {
    const source = input.source;
    if (link.machineId === null || source === 'user' || 'peer' in source) return input;
    if (source.agentSend !== true || source.title !== undefined) return input;
    const sender = await this.#d.repos.agents.findById(source.agentId);
    return sender ? { ...input, source: { ...source, title: sender.title } } : input;
  }

  /** What a worker on a machine needs of the attached items: only the hub's database has them. */
  async #attachedItems(
    link: WorkerLink,
    agentId: AgentId,
    input: InternalMessageInput,
  ): Promise<Pick<InternalMessageInput, 'attachedItems'>> {
    if (link.machineId === null || input.attachments.length === 0) return {};
    const agent = await this.#d.repos.agents.findById(agentId);
    if (!agent) return {};
    const ids = new Set(input.attachments.map((a) => a.itemId));
    const items = await this.#d.repos.items.listByProject(agent.projectId, true);
    return { attachedItems: items.filter((item) => ids.has(item.id)) };
  }

  /**
   * Starts a session on the task and sends it the task packet (`startTaskSession`); for the
   * host's own starts, such as handoffs (B2b) and requester routing.
   */
  startTaskSession(
    taskId: TaskId,
    options: SessionOptions,
    actor: AgentId | 'owner' | 'system',
    defaults: Partial<Pick<Agent, 'model' | 'effort' | 'account'>> = {},
  ): Promise<Agent> {
    return startTaskSession(
      {
        taskSessions: this.#d.taskSessions,
        sendMessage: (id, input) => this.sendMessage(id, input),
      },
      taskId,
      options,
      actor,
      defaults,
    );
  }

  /**
   * Asks the agent's worker, started if need be, for an automatic handoff turn. A worker that
   * will not start leaves no notice: the user did not ask for anything.
   */
  async handoff(agentId: AgentId, input: WorkerHandoffInput): Promise<HandoffAnswer> {
    let link: WorkerLink;
    try {
      link = await this.#ensureWorker(agentId, false);
    } catch (err) {
      if (err instanceof WorkerStartError) return 'unavailable';
      throw err;
    }
    const reply = await workerRequest(link.endpoint, 'POST', workerPaths.handoff(), input);
    if (reply.status === 404) return 'unavailable';
    if (reply.status !== 200) throw this.#replyError(link, workerPaths.handoff(), reply);
    return WorkerHandoffReply.parse(reply.body).queued ? 'queued' : 'declined';
  }

  /** The owner's Stop. */
  async interrupt(agentId: AgentId): Promise<void> {
    this.#d.onOwnerStop?.(agentId);
    await this.interruptTurn(agentId);
  }

  async interruptTurn(agentId: AgentId): Promise<void> {
    await this.#forward(agentId, workerPaths.interrupt());
  }

  /**
   * A running worker applies the change and writes the transcript's line about it. A worker that
   * is not running reads the agent row when it starts, so the host writes the line. An agent on
   * a machine gets no line then: the machine only stores the row the hub pushes.
   */
  async reloadConfig(agentId: AgentId, input: InternalConfigInput): Promise<void> {
    const agent = await this.#d.repos.agents.findById(agentId);
    if (!agent) throw new NotFoundError('agent', agentId);
    const remote =
      this.#d.remote !== undefined &&
      Boolean((await this.#d.repos.agents.machineOf([agentId])).get(agentId));
    const link = await this.#liveLink(agentId);
    if (link) {
      try {
        await this.#command(link, workerPaths.config(), input);
        return;
      } catch (err) {
        // A worker on its way out wrote nothing; the host writes the line.
        if (!(err instanceof WorkerGoneError)) throw err;
      }
    }
    if (input.before === null || remote) return;
    const after = input.after ?? agent;
    const change = configChange(input.before, after);
    if (change) await this.#d.records.configNotice(agentId, change);
    if (input.reason !== undefined && after.account !== input.before.account) {
      await this.#d.records.notice(agentId, input.reason);
    }
  }

  async stop(agentId: AgentId): Promise<void> {
    await this.#forward(agentId, workerPaths.stop());
  }

  /** `RunConfigChanges.change`: from the next turn on, with the chat's line about it. */
  changeRunConfig(agentId: AgentId, patch: RunConfigPatch): Promise<boolean> {
    return this.#runConfig.change(agentId, patch);
  }

  /**
   * Stops the agent and waits until its worker has exited, so nothing of its session is written
   * after. A worker that outlasts `timeoutMs` fails it; trying again is safe.
   */
  async stopAndWait(agentId: AgentId, timeoutMs = STOP_WAIT_MS): Promise<void> {
    await this.stop(agentId);
    const deadline = Date.now() + timeoutMs;
    while (this.#links.has(agentId) || this.#starting.has(agentId)) {
      if (Date.now() > deadline) {
        throw new LinkError('host_unavailable', 'The chat’s agent did not stop in time');
      }
      await delay(STOP_POLL_MS);
    }
  }

  async decidePermission(
    agentId: AgentId,
    requestId: PermissionRequestId,
    input: InternalPermissionInput,
  ): Promise<boolean> {
    const link = await this.#liveLink(agentId);
    if (!link) return false;
    if (input.answers && link.hello.protocolVersion < QUESTION_ANSWERS_PROTOCOL) {
      throw new LinkError(
        'unavailable',
        'this agent runs an older version of Modelboard, which cannot take answers to its ' +
          'questions; dismiss the question and type your answer in the chat',
      );
    }
    try {
      await this.#command(link, workerPaths.permission(requestId), input);
      return true;
    } catch (err) {
      if (err instanceof NotFoundError || err instanceof WorkerGoneError) return false;
      throw err;
    }
  }

  /**
   * The entries the agent's worker published that may not be in its session file yet; null when
   * the agent has no worker. A worker that cannot answer counts as having an empty tail.
   */
  async liveTail(agentId: AgentId): Promise<AgentEntry[] | null> {
    const link = this.#links.get(agentId);
    if (!link) return null;
    if (link.hello.protocolVersion < LIVE_TAIL_PROTOCOL) return [];
    try {
      const reply = await workerRequest(
        link.endpoint,
        'GET',
        workerPaths.live(),
        undefined,
        LIVE_TAIL_TIMEOUT_MS,
      );
      if (reply.status === 404) return [];
      if (reply.status !== 200) throw this.#replyError(link, workerPaths.live(), reply);
      return WorkerLiveResponse.parse(reply.body).entries;
    } catch (err) {
      if (!(err instanceof WorkerGoneError)) {
        this.#d.logger.warn({ err, agentId }, 'reading the worker live tail failed');
      }
      return [];
    }
  }

  async #requireAgent(agentId: AgentId): Promise<void> {
    if (!(await this.#d.repos.agents.findById(agentId))) throw new NotFoundError('agent', agentId);
  }

  async #liveLink(agentId: AgentId): Promise<WorkerLink | undefined> {
    return this.#links.get(agentId) ?? (await this.#starting.get(agentId)?.catch(() => undefined));
  }

  /** Forwards a command to the agent's worker; without a worker there is nothing to do. */
  async #forward(agentId: AgentId, path: string): Promise<void> {
    await this.#requireAgent(agentId);
    const link = await this.#liveLink(agentId);
    if (!link) return;
    try {
      await this.#command(link, path);
    } catch (err) {
      if (!(err instanceof WorkerGoneError)) throw err;
    }
  }

  async #command(link: WorkerLink, path: string, body: unknown = {}): Promise<void> {
    const reply = await workerRequest(link.endpoint, 'POST', path, body);
    if (reply.status >= 200 && reply.status < 300) return;
    throw this.#replyError(link, path, reply);
  }

  #replyError(link: WorkerLink, path: string, reply: WorkerReply): Error {
    const body = reply.body as { error?: { message?: string; details?: unknown } } | undefined;
    const message = body?.error?.message ?? `Worker answered ${String(reply.status)} to ${path}`;
    if (
      (body as { error?: { code?: string } } | undefined)?.error?.code === 'machine_unavailable'
    ) {
      return new LinkError('machine_unavailable', message);
    }
    switch (reply.status) {
      case 404:
        return new NotFoundError('resource', path);
      case 400:
        return new LinkError('validation_failed', message, body?.error?.details);
      case 503:
        return new WorkerGoneError(message);
      default:
        this.#d.logger.error({ agentId: link.agentId, path, status: reply.status }, message);
        return new Error(`Agent worker: ${message}`);
    }
  }

  #socketFor(agentId: AgentId): string {
    return join(this.#d.socketsDir, `${agentId}.sock`);
  }

  /** `notify`: a worker that will not start leaves a notice in the transcript. */
  #ensureWorker(agentId: AgentId, notify = true): Promise<WorkerLink> {
    const existing = this.#links.get(agentId);
    if (existing) return Promise.resolve(existing);
    let starting = this.#starting.get(agentId);
    if (!starting) {
      starting = this.#startWorker(agentId, notify).finally(() => {
        this.#starting.delete(agentId);
      });
      this.#starting.set(agentId, starting);
    }
    return starting;
  }

  async #startWorker(agentId: AgentId, notify: boolean): Promise<WorkerLink> {
    const { launcher, logger, records, remote } = this.#d;
    const machineId = remote
      ? (await this.#d.repos.agents.machineOf([agentId])).get(agentId)
      : null;
    if (remote && machineId) {
      // The machine's host starts the worker, prunes the agent's old rows first, and leaves its
      // own notice if the start fails.
      let hello: WorkerHello;
      try {
        hello = await remote.launch(machineId, agentId);
      } catch (err) {
        if (err instanceof LinkError || err instanceof NotFoundError) throw err;
        logger.error({ err, agentId, machineId }, 'starting the agent worker on a machine failed');
        throw new WorkerStartError('The agent could not be started');
      }
      logger.debug({ agentId, machineId, pid: hello.pid }, 'a machine started the agent worker');
      return this.#connect(agentId, remote.workerEndpoint(machineId, agentId), machineId);
    }
    try {
      return await this.#connect(agentId);
    } catch {
      // No worker yet.
    }
    const socketPath = this.#socketFor(agentId);
    try {
      await this.#d.beforeStart?.(agentId);
    } catch (err) {
      logger.warn({ err, agentId }, 'preparing the agent before its worker starts failed');
    }
    try {
      await launcher.launch(agentId, socketPath);
    } catch (err) {
      logger.error({ err, agentId }, 'starting the agent worker failed');
      if (notify) {
        const reason = err instanceof Error ? err.message : String(err);
        await records
          .notice(agentId, `Could not start the agent: ${reason}`)
          .catch(() => undefined);
      }
      throw new WorkerStartError('The agent could not be started');
    }
    const deadline = Date.now() + (this.#d.startTimeoutMs ?? 30_000);
    for (;;) {
      try {
        return await this.#connect(agentId);
      } catch (err) {
        if (Date.now() > deadline) {
          logger.error({ err, agentId }, 'the agent worker did not answer');
          throw new WorkerStartError('The agent did not start in time');
        }
        await delay(100);
      }
    }
  }

  /** Connects to the agent's worker and takes over its slot state. */
  async #connect(
    agentId: AgentId,
    endpoint: WorkerEndpoint = localEndpoint(this.#socketFor(agentId)),
    machineId: string | null = null,
  ): Promise<WorkerLink> {
    const { logger } = this.#d;
    let link: WorkerLink | null = null;
    // A worker writes its hello and replays the signals it buffered while no host listened in
    // one go, so lines can arrive before `link` is set; they are delivered once it is.
    const early: { ended: boolean; messages: WorkerStreamMessage[] } = {
      ended: false,
      messages: [],
    };
    const stream = await openWorkerStream(
      endpoint,
      workerPaths.events(),
      {
        logger,
        onMessage: (message) => {
          if (link) this.#onMessage(link, message);
          else early.messages.push(message);
        },
        onClose: () => {
          if (link) this.#lost(link);
          else early.ended = true;
        },
      },
      this.#d.helloTimeoutMs ?? 2_000,
    );
    const { hello } = stream;
    if (hello.agentId !== agentId) {
      stream.close();
      throw new Error(`Socket of agent ${agentId} answered for ${hello.agentId}`);
    }
    if (hello.protocolVersion !== WORKER_PROTOCOL_VERSION) {
      logger.warn(
        { agentId, theirs: hello.protocolVersion, ours: WORKER_PROTOCOL_VERSION },
        'agent worker speaks another protocol version; routing what this host understands',
      );
    }
    const existing = this.#links.get(agentId);
    if (existing) {
      stream.close();
      return existing;
    }
    link = { agentId, endpoint, machineId, hello, close: stream.close };
    this.#links.set(agentId, link);
    if (machineId === null) this.#d.brokerNames?.track(agentId);
    logger.info(
      { agentId, release: hello.release, status: hello.status, slot: hello.slot },
      'connected to agent worker',
    );
    this.#onSlot(link, hello.slot);
    for (const message of early.messages.splice(0)) this.#onMessage(link, message);
    if (early.ended) this.#lost(link);
    return link;
  }

  #onMessage(link: WorkerLink, message: WorkerStreamMessage): void {
    switch (message.type) {
      case 'event':
        if ('board' in message.event) {
          this.#d.bus.publishBoard(message.event.board);
          return;
        }
        if (
          message.event.event.type === 'agent.entry' ||
          message.event.event.type === 'agent.delta'
        ) {
          this.#d.taskRuntime?.output(link.agentId);
        }
        if (message.event.event.type === 'agent.entry') {
          const { entry } = message.event.event;
          const error = entry.kind === 'turn_result' && entry.isError ? entry.error : null;
          if (error && PROMPT_TOO_LONG_TEXT.test(error)) this.#d.onRanOut?.(link.agentId);
        }
        if (message.event.event.type === 'agent.upserted') {
          this.#d.taskRuntime?.agentChanged(message.event.event.agent);
        }
        if (message.event.event.type === 'agent.upserted' && link.machineId !== null) {
          this.#publishMerged(link.agentId, message.event.projectId, message.event.event.agent);
        } else if (
          message.event.event.type === 'agent.upserted' &&
          link.hello.protocolVersion < TASK_SESSIONS_PROTOCOL
        ) {
          this.#publishFilled(link.agentId, message.event.projectId, message.event.event.agent);
        } else if (
          message.event.event.type === 'task.upserted' &&
          message.event.event.task.path === null
        ) {
          this.#publishTaskFilled(link.agentId, message.event.projectId, message.event.event.task);
        } else {
          this.#d.bus.publish(message.event.projectId, placeEntry(message.event.event));
        }
        return;
      case 'task':
        void this.#d.taskRuntime?.signal(link.agentId, message.signal);
        return;
      case 'slot':
        this.#onSlot(link, message.state);
        return;
      case 'tool_call':
        void this.#runTool(link, message.callId, message.name, message.args, message.hops);
        return;
      case 'turn_limit':
        void this.#d
          .onTurnLimit?.(link.agentId, message.resetsAt, message.account)
          .catch((err: unknown) => {
            this.#d.logger.error({ err, agentId: link.agentId }, 'acting on a usage limit failed');
          });
        return;
      case 'hello':
        return;
    }
  }

  /**
   * A worker of an earlier release publishes its agent without `taskId`, `role` and `closedAt`:
   * take them from the database, so that clients do not see the session leave its task or a
   * closed chat come back. Its other events
   * are not held back; agent events stay in order among themselves.
   */
  #publishFilled(agentId: AgentId, projectId: ProjectId, agent: Agent): void {
    const previous = this.#filling.get(agentId) ?? Promise.resolve();
    const next = previous
      .then(async () => {
        const stored = await this.#d.repos.agents.findById(agent.id);
        const filled = stored
          ? { ...agent, taskId: stored.taskId, role: stored.role, closedAt: stored.closedAt }
          : agent;
        this.#d.bus.publish(projectId, { type: 'agent.upserted', agent: filled });
      })
      .catch((err: unknown) => {
        this.#d.logger.warn({ err, agentId }, 'reading an agent’s task failed');
        this.#d.bus.publish(projectId, { type: 'agent.upserted', agent });
      });
    this.#filling.set(agentId, next);
    void next.finally(() => {
      if (this.#filling.get(agentId) === next) this.#filling.delete(agentId);
    });
  }

  /**
   * A machine's worker publishes its agent with the machine's copy of the config columns, which
   * the hub owns: take those from the hub's row, so that a stale title never reaches a browser.
   */
  #publishMerged(agentId: AgentId, projectId: ProjectId, agent: Agent): void {
    const previous = this.#filling.get(agentId) ?? Promise.resolve();
    const next = previous
      .then(async () => {
        const stored = await this.#d.repos.agents.findById(agent.id);
        const merged = stored
          ? {
              ...agent,
              title: stored.title,
              model: stored.model,
              effort: stored.effort,
              account: stored.account,
              taskId: stored.taskId,
              role: stored.role,
              closedAt: stored.closedAt,
              pendingPickup: stored.pendingPickup,
              parentAgentId: stored.parentAgentId,
              forkedFrom: stored.forkedFrom,
            }
          : agent;
        this.#d.bus.publish(projectId, { type: 'agent.upserted', agent: merged });
      })
      .catch((err: unknown) => {
        this.#d.logger.warn({ err, agentId }, 'reading an agent’s config failed');
      });
    this.#filling.set(agentId, next);
    void next.finally(() => {
      if (this.#filling.get(agentId) === next) this.#filling.delete(agentId);
    });
  }

  /**
   * A worker of an earlier release publishes its tasks without `path`: take it from the database,
   * so that clients do not see the task's key fall back to its number.
   */
  #publishTaskFilled(agentId: AgentId, projectId: ProjectId, task: Task): void {
    const previous = this.#filling.get(agentId) ?? Promise.resolve();
    const next = previous
      .then(async () => {
        const stored = await this.#d.repos.tasks.findById(task.id);
        const filled = { ...task, path: stored?.path ?? null };
        this.#d.bus.publish(projectId, { type: 'task.upserted', task: filled });
      })
      .catch((err: unknown) => {
        this.#d.logger.warn({ err, taskId: task.id }, 'reading a task’s path failed');
        this.#d.bus.publish(projectId, { type: 'task.upserted', task });
      });
    this.#filling.set(agentId, next);
    void next.finally(() => {
      if (this.#filling.get(agentId) === next) this.#filling.delete(agentId);
    });
  }

  /** The turn slots the machine's agents draw from: the hub's own, or the machine's. */
  #slotsOf(machineId: string | null): SlotScheduler {
    const { machineSlots, scheduler } = this.#d;
    return machineId !== null && machineSlots ? machineSlots.of(machineId) : scheduler;
  }

  #onSlot(link: WorkerLink, state: WorkerSlotState): void {
    const scheduler = this.#slotsOf(link.machineId);
    const { agentId } = link;
    if (state === 'none') {
      scheduler.release(agentId);
    } else if (state === 'held') {
      scheduler.hold(agentId);
    } else {
      const now = scheduler.request(agentId, () => {
        void this.#answerSlot(link, true);
      });
      void this.#answerSlot(link, now);
    }
  }

  async #answerSlot(link: WorkerLink, granted: boolean): Promise<void> {
    if (this.#links.get(link.agentId) !== link) {
      if (granted) this.#slotsOf(link.machineId).release(link.agentId);
      return;
    }
    try {
      await this.#command(link, workerPaths.slot(), { granted });
    } catch (err) {
      this.#d.logger.warn({ err, agentId: link.agentId }, 'answering a slot request failed');
      if (granted) this.#slotsOf(link.machineId).release(link.agentId);
    }
  }

  async #runTool(
    link: WorkerLink,
    callId: string,
    name: string,
    args: unknown,
    hops: number,
  ): Promise<void> {
    const { logger, spawnAgents, board, peers, repos, tasks, taskSessions, clock } = this.#d;
    const { onHandoff, models } = this.#d;
    if (name === OPEN_SUBTASK_TOOL) {
      const key = await openSubtaskKey(repos, logger, link.agentId);
      await this.#returnTool(link, callId, { text: key ?? '' });
      return;
    }
    if (name === REMIND_BUSY_ABOVE_TOOL) {
      const above = (await repos.settings.get()).remindBusyAboveTokens;
      await this.#returnTool(link, callId, { text: above === null ? '' : String(above) });
      return;
    }
    if (name === MCP_TOOLS_TOOL || name === MCP_CALL_TOOL) {
      await this.#returnTool(link, callId, await this.#runMcp(link, name, args));
      return;
    }
    const { allowAgents } = this.#d;
    if (link.machineId !== null && allowAgents) {
      const refused = await scopeRefusal({ repos, allowAgents }, link.machineId, name, args);
      if (refused !== null) {
        await this.#returnTool(link, callId, { text: refused, isError: true });
        return;
      }
    }
    const tool = hostTools(
      {
        spawnAgents,
        board,
        peers,
        repos,
        tasks,
        taskSessions,
        clock,
        onHandoff,
        sendMessage: (id, input) => this.sendMessage(id, input),
        stop: (id) => this.stop(id),
        models,
        changeRunConfig: (id, patch) => this.changeRunConfig(id, patch),
      },
      link.agentId,
      hops,
    ).find((t) => t.name === name);
    const outcome: ToolOutcome = tool
      ? await tool.handler(args).catch((err: unknown) => {
          logger.error({ err, agentId: link.agentId, tool: name }, 'host tool failed');
          return { text: `${name} failed: ${String(err)}`, isError: true };
        })
      : { text: `This agent host has no tool named ${name}.`, isError: true };
    await this.#returnTool(link, callId, outcome);
  }

  /**
   * Proxied MCP tools. Credentials stay on this computer, so the agents of paired machines get
   * none: their worker is told there are no servers and a call is refused.
   */
  async #runMcp(link: WorkerLink, name: string, args: unknown): Promise<ToolOutcome> {
    const { mcp, repos, logger } = this.#d;
    if (name === MCP_TOOLS_TOOL) {
      const agent = link.machineId === null ? await repos.agents.findById(link.agentId) : null;
      const servers = mcp && agent ? await mcp.toolsFor(agent.projectId) : [];
      return { text: JSON.stringify({ servers }) };
    }
    const parsed = McpCallArgs.safeParse(args);
    if (!parsed.success) return { text: 'Malformed MCP call.', isError: true };
    const agent = link.machineId === null ? await repos.agents.findById(link.agentId) : null;
    if (!mcp || !agent)
      return { text: 'MCP servers are not available to this agent.', isError: true };
    return mcp.call(agent.projectId, parsed.data).catch((err: unknown) => {
      logger.error({ err, agentId: link.agentId }, 'MCP call failed');
      return { text: 'The MCP call failed.', isError: true };
    });
  }

  async #returnTool(link: WorkerLink, callId: string, outcome: ToolOutcome): Promise<void> {
    try {
      await this.#command(link, workerPaths.toolResult(callId), outcome);
    } catch (err) {
      this.#d.logger.warn({ err, agentId: link.agentId, callId }, 'returning a tool result failed');
    }
  }

  /** Drops a link without treating the worker as lost. */
  #forget(link: WorkerLink): void {
    link.close();
    if (this.#links.get(link.agentId) !== link) return;
    this.#links.delete(link.agentId);
    this.#slotsOf(link.machineId).release(link.agentId);
  }

  /** The worker's stream ended: reconnect if it is still there, else reset its agent. */
  #lost(link: WorkerLink): void {
    const { agentId } = link;
    if (this.#links.get(agentId) !== link) return;
    this.#links.delete(agentId);
    this.#slotsOf(link.machineId).release(agentId);
    if (this.#closed) return;
    setTimeout(() => {
      void this.#afterLoss(agentId, link.machineId);
    }, LOST_CHECK_MS).unref();
  }

  async #afterLoss(agentId: AgentId, machineId: string | null): Promise<void> {
    if (this.#closed || this.#links.has(agentId) || this.#starting.has(agentId)) return;
    if (machineId !== null) {
      // Only the machine's host decides that a worker died: asking it to relay reconnects, or
      // makes it reset the agent and send `worker_exited`. While the link is down there is
      // nothing to do: the machine's workers go on, and its link coming up adopts them.
      try {
        await this.#connect(agentId, this.#d.remote?.workerEndpoint(machineId, agentId), machineId);
      } catch (err) {
        this.#d.logger.debug({ err, agentId, machineId }, 'a machine’s worker is not reachable');
      }
      return;
    }
    try {
      await this.#connect(agentId);
      return;
    } catch {
      // The worker is gone.
    }
    this.#d.brokerNames?.untrack(agentId);
    const { repos, records, logger } = this.#d;
    try {
      const reset = await recoverAgents(repos, records, 'Interrupted: the agent process stopped.', {
        only: agentId,
      });
      for (const { deniedRequests } of reset) {
        logger.warn({ agentId }, 'agent worker ended mid-turn');
        await this.#d.taskRuntime?.processDied(agentId, deniedRequests);
      }
    } catch (err) {
      logger.error({ err, agentId }, 'resetting an agent after its worker ended failed');
    }
  }
}
