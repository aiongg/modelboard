import { existsSync, unlinkSync } from 'node:fs';
import type { Logger } from 'pino';
import { createMcpProxy } from './mcp/setup.ts';
import type { AppDatabase } from '@modelboard/core';
import {
  ClaudeAccountDirectory,
  ClaudeQuotaFiles,
  createDatabase,
  databaseLabel,
  enableOutboxCapture,
  createRepositories,
  KyselyTransactionRunner,
  makeCatchupRefresh,
  linkIoPorts,
  projectIoDeps,
  makeUseCases,
  CachedGithub,
  GhCliGithub,
  GitCli,
  NO_TEXT_SEARCH,
  NodeFileSystem,
  peerApiFiles,
  runMigrations,
  systemClock,
} from '@modelboard/core';
import {
  STORE_ACCOUNT_EMAILS,
  taskKey,
  type AgentId,
  type ProjectEvent,
  type WorkerTaskSignal,
} from '@modelboard/shared';
import { BrokerNames } from './supervisor/broker-names.ts';
import type { Config } from './config.ts';
import { HostEventBus } from './link/event-bus.ts';
import { createLinkServer, listenOnSocket } from './link/server.ts';
import { createLogger } from './logger.ts';
import type { AgentRuntime } from './runtime/agent-runtime.ts';
import { ClaudeAgentSdkRuntime } from './runtime/claude-agent-sdk-runtime.ts';
import { runtimeSummarizer } from './runtime/runtime-summarizer.ts';
import { AgentRecords } from './sessions/agent-records.ts';
import { CommandCatalog } from './sessions/command-catalog.ts';
import { pruneLegacyAgent, pruneLegacyEntries } from './sessions/legacy-entries.ts';
import { ModelCatalog } from './sessions/model-catalog.ts';
import { AgentSessionFiles, SessionFileIndexes } from './sessions/session-files.ts';
import { TranscriptService } from './sessions/transcript-service.ts';
import { TaskRouter } from './tasks/task-router.ts';
import { backfillTaskStates } from './tasks/state-backfill.ts';
import { internalApiClient, machineModels } from './machines/internal-api.ts';
import { MachineOutboxReader } from './machines/outbox-reader.ts';
import { MachineAccounts } from './machines/machine-accounts.ts';
import { RemoteWorkers } from './machines/remote-workers.ts';
import { RoutingTranscripts } from './machines/remote-transcripts.ts';
import type { LocalTranscripts } from './machines/remote-transcripts.ts';
import { runnerRoutes } from './machines/runner-routes.ts';
import { RunnerWorkers } from './supervisor/runner-workers.ts';
import { PeerRateLimit } from './tools/peer-rate-limit.ts';
import { readTranscriptRetention } from './runtime/claude-settings.ts';
import { childProcessForker, makeTranscriptFork } from './sessions/fork.ts';
import { makeRewind } from './sessions/rewind.ts';
import { accountConfigDirs, namedConfigDirs, sessionConfigDir } from './sessions/transcripts.ts';
import {
  DetachedWorkerLauncher,
  InProcessWorkerLauncher,
  SystemdWorkerLauncher,
} from './supervisor/launcher.ts';
import { MachineSlots, ProcMeminfoProbe, SlotScheduler } from './supervisor/slot-scheduler.ts';
import { AutoAccount } from './supervisor/auto-account.ts';
import { ContextSampler } from './supervisor/context-sampler.ts';
import { HandoffGuard } from './supervisor/handoff-guard.ts';
import type { HandoffGuardDeps } from './supervisor/handoff-guard.ts';
import { HandoffScheduler } from './supervisor/handoff-scheduler.ts';
import { WorkerSupervisor } from './supervisor/supervisor.ts';
import { TaskSessions } from './supervisor/task-sessions.ts';
import { startWorker } from './worker/worker.ts';

/**
 * What a worker process needs that its login shell does not give it, as this host resolved it.
 * CLAUDE_CONFIG_DIR passes on only when set: Claude Code reads `~/.claude.json` only without it.
 * PATH too: an install made by scripts/install.sh gives its services the PATH of the user's
 * interactive shell, which a login shell may not set up (node from a version manager in .zshrc).
 */
const workerEnv = (config: Config): Record<string, string> => ({
  ...(config.claudeConfigDirSet && { CLAUDE_CONFIG_DIR: config.defaultClaudeConfigDir }),
  ...(config.path && { PATH: config.path }),
  NODE_ENV: config.nodeEnv,
  LOG_LEVEL: config.logLevel,
  DATABASE_PATH: config.databasePath,
  CLAUDE_BIN: config.claudeBin,
  GH_BIN: config.ghBin,
  CLAUDE_ACCOUNT_CMD: config.claudeAccountCmd,
  AGENT_IDLE_TIMEOUT: String(config.idleTimeoutMs / 1000),
  AGENT_SOCKETS_DIR: config.agentSocketsDir,
});

export interface StartAgentHostOptions {
  /**
   * An open database, which stays open on `stop`; else one opened from `config.database`. The
   * API and agent host of one instance started in one process share it: on SQLite each would
   * otherwise block the whole process waiting on the other's write lock.
   */
  database?: AppDatabase;
  logger?: Logger;
  /** The model runtime; the Claude Agent SDK unless given (tests pass a fake). */
  runtime?: AgentRuntime;
  /** Tests shorten the times of the handoff guard and of the context readings. */
  handoffGuard?: Pick<
    HandoffGuardDeps,
    'tickMs' | 'promptWaitMs' | 'ownerTalkMs' | 'sizeSettlesMs' | 'turnSettlesMs'
  >;
  contextSampleMs?: number;
  /** How often the hub's host looks for machines whose outbox to read; tests shorten it. */
  outboxRefreshMs?: number;
  /** Tests: called after a machine's `task_signal` op was applied and the task told. */
  onTaskSignal?: (agentId: AgentId, signal: WorkerTaskSignal) => void;
  /** Tests: called after a machine's `worker_exited` op was applied and its agent's task told. */
  onWorkerExited?: (agentId: AgentId, deniedRequests: string[]) => void;
  /**
   * Called once the `restart` command (`internalPaths.restart`) stopped this host, leaving its
   * workers running: `main` exits for the service manager to start it again. Without it the
   * command is refused.
   */
  onRestart?: () => void;
  /** Tests: the protocol version an in-process worker reports, to stand in for earlier releases. */
  inProcessProtocol?: (agentId: AgentId) => number | undefined;
}

export interface AgentHost {
  /** Closes the link socket and the database. Agent workers keep running, except in-process ones. */
  stop(): Promise<void>;
  /** The workers running in this process (`WORKER_MODE=inprocess`), for tests that end one. */
  inProcessWorkers: ReadonlyMap<AgentId, { shutdown(notice: string): Promise<void> }>;
}

export const startAgentHost = async (
  config: Config,
  options: StartAgentHostOptions = {},
): Promise<AgentHost> => {
  const logger = options.logger ?? createLogger(config);

  const database =
    options.database ??
    createDatabase(config.database, {
      onPoolError: (err) => {
        logger.error({ err }, 'database connection error');
      },
    });
  await runMigrations(database);
  const { db } = database;
  // Runner mode (the hub's host runs this machine's agents' tasks) is set by a file that the
  // move writes next to the database.
  const runner = existsSync(config.runnerModeFile);
  if (runner) {
    if (config.database.dialect !== 'sqlite') throw new Error('Runner mode needs SQLite');
    await enableOutboxCapture(database);
    logger.info('runner mode');
  }

  const repos = createRepositories(db, logger);
  const bus = new HostEventBus();
  const accounts = new ClaudeAccountDirectory(config.claudeAccountCmd);
  const fs = new NodeFileSystem(config.homeDir);
  const configDirs = (): Promise<string[]> =>
    accountConfigDirs(accounts, config.defaultClaudeConfigDir, logger);
  const tx = new KyselyTransactionRunner(database, logger);
  const indexes = new SessionFileIndexes(logger);
  // Reads the live tail through the supervisor, which is set up below.
  const localTranscripts = new TranscriptService({
    repos,
    tx,
    configDirs,
    liveTail: (agentId) =>
      runner ? runnerWorkers.liveTail(agentId) : supervisor.liveTail(agentId),
    logger,
    indexes,
  });
  const internal = internalApiClient(peerApiFiles(config.socketPath));
  const remote = runner ? undefined : new RemoteWorkers(peerApiFiles(config.socketPath), repos);
  // A machine's agents' transcripts are read on that machine.
  const transcripts: LocalTranscripts = remote
    ? new RoutingTranscripts(localTranscripts, remote, repos)
    : localTranscripts;
  // This computer's folders; the host never searches file text.
  const io = {
    fs,
    git: new GitCli(),
    github: new CachedGithub(new GhCliGithub(config.ghBin)),
    textSearch: NO_TEXT_SEARCH,
  };
  const quota = new ClaudeQuotaFiles(config.quotaDir, {
    refreshCommand: config.quotaRefreshCmd,
    staleAfterMs: 5 * 60_000,
    refreshIntervalMs: 5 * 60_000,
  });
  const useCases = makeUseCases({
    repos,
    tx,
    clock: systemClock,
    events: bus,
    boardEvents: bus,
    ...projectIoDeps(repos, (machineId) =>
      machineId === null || !remote ? io : linkIoPorts(remote.ioCall(machineId)),
    ),
    accounts,
    quota,
    transcripts,
  });
  const runtime =
    options.runtime ??
    new ClaudeAgentSdkRuntime({
      claudeBin: config.claudeBin,
      homeDir: config.homeDir,
      logger,
    });
  const catchups = makeCatchupRefresh({
    repos,
    tx,
    clock: systemClock,
    events: bus,
    transcripts,
    summarizer: runtimeSummarizer(runtime, logger),
    onError: (err, taskId) => {
      logger.error({ err, taskId }, 'refreshing a catch-up failed');
    },
  });
  // Refreshes a stopped host left marked as running will never end.
  if (!runner) await catchups.clearRefreshes();
  const protocolOf = (agentId: AgentId): { protocolVersion?: number } => {
    const protocolVersion = options.inProcessProtocol?.(agentId);
    return protocolVersion === undefined ? {} : { protocolVersion };
  };
  const inProcess =
    config.workerMode === 'inprocess'
      ? new InProcessWorkerLauncher((agentId, socketPath) =>
          startWorker({
            agentId,
            socketPath,
            release: config.releaseDir,
            repos,
            tx,
            io,
            runtime,
            accounts,
            clock: systemClock,
            logger: logger.child({ agentId }),
            idleTimeoutMs: config.idleTimeoutMs,
            defaultConfigDir: config.defaultClaudeConfigDir,
            runnerModeFile: config.runnerModeFile,
            ...protocolOf(agentId),
          }),
        )
      : null;
  const slots = new SlotScheduler({
    maxRunning: config.maxRunningAgents,
    minFreeBytes: config.minFreeMemoryBytes,
    probe: new ProcMeminfoProbe(),
    logger,
  });
  const machineSlots = new MachineSlots(logger);
  const readLimits = async (): Promise<void> => {
    const { maxRunningAgents, machineMaxRunningAgents } = await repos.settings.get();
    const maxRunning = maxRunningAgents ?? config.maxRunningAgents;
    slots.setMaxRunning(maxRunning);
    machineSlots.setLimits(machineMaxRunningAgents);
    logger.info({ maxRunning, machines: machineMaxRunningAgents }, 'simultaneous agents limits');
  };
  // One read after another, so an earlier answer never replaces a later one.
  let limitsRead = readLimits();
  await limitsRead;
  const onSettingsChanged = (): void => {
    limitsRead = limitsRead.then(readLimits).catch((err: unknown) => {
      logger.error({ err }, 'reading the simultaneous agents limits failed');
    });
  };
  const workerOptions = {
    releaseDir: config.workerReleaseDir,
    env: workerEnv(config),
    shell: config.workerShell,
    logger,
  };
  // Starts sessions through the supervisor, which is set up below.
  const taskRuntime: TaskSessions = new TaskSessions({
    repos,
    tasks: useCases.tasks,
    items: useCases.items,
    startTaskSession: async (taskId, { handoffFrom, ...next }) => {
      await supervisor.startTaskSession(taskId, { ...next, handoffFrom }, handoffFrom);
    },
    decidePermission: (agentId, requestId, input) =>
      supervisor.decidePermission(agentId, requestId, { ...input, fromAsk: true }),
    limitHandoff: (agentId) => guard.requested(agentId),
    goesOn: (agentId, tooLong) => guard.goesOn(agentId, tooLong),
    clock: systemClock,
    logger,
  });
  const records = new AgentRecords(
    repos,
    bus,
    systemClock,
    new AgentSessionFiles(repos, systemClock, configDirs, logger, indexes),
    logger,
  );
  const forkTranscript = makeTranscriptFork({
    repos,
    tx,
    records,
    clock: systemClock,
    configDirs,
    transcript: (agentId) => localTranscripts.listAll(agentId),
    forker: childProcessForker,
    logger,
  });
  const rewind = makeRewind({
    repos,
    records,
    clock: systemClock,
    configDirs,
    transcript: (agentId) => localTranscripts.listAll(agentId),
    forker: childProcessForker,
    stopWorker: (agentId) => supervisor.stopAndWait(agentId),
    ...(remote && { remote }),
    logger,
  });
  const launcher =
    inProcess ??
    (config.workerMode === 'detached'
      ? new DetachedWorkerLauncher({ ...workerOptions, logDir: config.workerLogDir })
      : new SystemdWorkerLauncher({
          ...workerOptions,
          memoryMax: config.workerMemoryMax,
          // The URL holds the password; detached and in-process workers inherit it.
          passEnv: config.database.dialect === 'postgres' ? ['DATABASE_URL'] : [],
        }));
  // Workers of earlier releases may have written rows since the last prune.
  const beforeStart = async (agentId: AgentId): Promise<void> => {
    await pruneLegacyAgent({ repos, tx, transcripts: localTranscripts, logger }, agentId);
  };
  const runnerWorkers: RunnerWorkers = new RunnerWorkers({
    launcher,
    socketsDir: config.agentSocketsDir,
    repos,
    records,
    logger,
    beforeStart,
  });
  const mcp = await createMcpProxy({
    secretKeyFile: config.secretKeyFile,
    repos,
    clock: systemClock,
    boardEvents: bus,
    logger,
  });
  const brokerNames = new BrokerNames({
    runtimeDir: process.env['XDG_RUNTIME_DIR'],
    logger,
    describe: async (agentId) => {
      const agent = await repos.agents.findById(agentId);
      if (!agent) return null;
      const task = agent.taskId ? await repos.tasks.findById(agent.taskId) : undefined;
      if (!task) return agent.title;
      const project = await repos.projects.findById(task.projectId);
      const key = project ? taskKey(project.key, task) : '';
      return `${agent.title} — ${key} ${task.title}`;
    },
  });
  const models = new ModelCatalog(() => runtime.listModels(), logger);
  const supervisor: WorkerSupervisor = new WorkerSupervisor({
    launcher,
    brokerNames,
    ...(mcp && { mcp }),
    ...(remote && {
      remote,
      allowAgents: async (machineId: string) =>
        (await internal.machines()).some((m) => m.id === machineId && m.allowAgents),
    }),
    socketsDir: config.agentSocketsDir,
    repos,
    records,
    bus,
    spawnAgents: useCases.spawnAgents,
    board: useCases.board,
    tasks: useCases.tasks,
    taskSessions: useCases.taskSessions,
    clock: systemClock,
    peers: {
      agents: useCases.agents,
      machines: () => internal.machines(),
      limit: new PeerRateLimit(),
      logger,
    },
    agents: useCases.agents,
    models: (machineId) =>
      machineId === null ? models.list() : machineModels(internal, machineId, logger),
    scheduler: slots,
    machineSlots,
    taskRuntime,
    onHandoff: (request): Promise<void> =>
      taskRuntime.handoffRecorded(request.sessionId, supervisor.workerProtocol(request.sessionId)),
    logger,
    beforeStart,
    holdMessage: (agentId, input) => guard.hold(agentId, input),
    onRanOut: (agentId) => {
      guard.ranOut(agentId);
    },
    onOwnerStop: (agentId) => {
      guard.ownerStopped(agentId);
    },
    beforeTurn: (agentId) => autoAccount.beforeTurn(agentId),
    onTurnLimit: (agentId, resetsAt, ranOn) => autoAccount.onTurnLimit(agentId, resetsAt, ranOn),
  });
  const guard: HandoffGuard = new HandoffGuard({
    repos,
    transcripts,
    clock: systemClock,
    agents: useCases.agents,
    supervisor,
    notice: (agentId, text) => records.notice(agentId, text),
    onGaveUp: (agentId, reason) => taskRuntime.handoffGaveUp(agentId, reason),
    logger,
    ...options.handoffGuard,
  });
  const sampler = new ContextSampler({
    repos,
    configDirs,
    localOnly: !runner,
    logger,
    ...(options.contextSampleMs !== undefined && { intervalMs: options.contextSampleMs }),
  });
  // Runner mode is left out: its agent writes are copied to the hub (`enableOutboxCapture`).
  if (STORE_ACCOUNT_EMAILS && !runner) {
    try {
      const moved = await useCases.autoAccount.storeAccountEmails(await accounts.list());
      if (moved.length > 0) logger.info({ chats: moved.length }, 'stored accounts by login email');
    } catch (err) {
      logger.warn({ err }, 'storing accounts by login email failed');
    }
  }
  const autoAccount = new AutoAccount({
    repos,
    settings: useCases.settings,
    autoAccount: useCases.autoAccount,
    quota,
    ...(remote && { machines: new MachineAccounts(internal) }),
    supervisor,
    clock: systemClock,
    logger,
  });
  const slashCommands = new CommandCatalog(
    async (cwd, account) =>
      runtime.listCommands(cwd, await sessionConfigDir(accounts, account, logger)),
    logger,
  );

  const { adopted, recovered } = await (runner ? runnerWorkers : supervisor).start();
  if (adopted > 0) logger.info({ adopted }, 'adopted running agent workers');
  if (recovered > 0) logger.info({ recovered }, 'reset agents interrupted by the last stop');
  const handoffs = new HandoffScheduler({
    repos,
    clock: systemClock,
    handoff: (agentId, input) => supervisor.handoff(agentId, input),
    slotFree: () => slots.free,
    handoffAccountFull: (agent) => autoAccount.handoffAccountFull(agent),
    dropSwitchHandoff: (agentId) => useCases.autoAccount.dropSwitchHandoff(agentId),
    logger,
  });
  sampler.start();
  if (!runner) {
    guard.start();
    handoffs.start();
    taskRuntime.start();
    autoAccount.start();
  }
  const router = new TaskRouter({
    repos,
    tasks: useCases.tasks,
    taskSessions: useCases.taskSessions,
    sendMessage: (agentId, input) => supervisor.sendMessage(agentId, input),
    startTaskSession: (taskId, options, actor, defaults) =>
      supervisor.startTaskSession(taskId, options, actor, defaults),
    lastReply: async (agentId) => (await useCases.agents.readForPeer(agentId)).lastReply,
    logger,
  });
  const outboxReader = new MachineOutboxReader({
    api: internal,
    outbox: useCases.machineOutbox,
    logger,
    apply: {
      hasLiveStream: (agentId) => supervisor.hasLink(agentId),
      taskSignal: async (agentId, signal) => {
        await taskRuntime.signal(agentId, signal);
        options.onTaskSignal?.(agentId, signal);
      },
      workerExited: async (agentId, deniedRequests) => {
        await taskRuntime.processDied(agentId, deniedRequests);
        options.onWorkerExited?.(agentId, deniedRequests);
      },
    },
    onOnline: async (machineId) => {
      const adopted = await supervisor.adoptMachine(machineId);
      if (adopted > 0) logger.info({ machineId, adopted }, 'adopted a machine’s workers');
    },
    ...(options.outboxRefreshMs !== undefined && { refreshMs: options.outboxRefreshMs }),
  });
  if (!runner) outboxReader.start();
  let stopping = false;
  // Work started here that reads the database; `stop` waits for it before closing the database.
  const background: Promise<unknown>[] = [];
  if (!runner) {
    background.push(
      router
        .recover()
        .catch((err: unknown) => {
          logger.error({ err }, 'routing missed task events failed');
        })
        .finally(() => {
          if (!stopping) router.start();
        }),
    );
  }
  const onTaskEvent = (event: ProjectEvent): void => {
    router.handle(event);
  };
  const stopRouting = bus.subscribe((hostEvent) => {
    if ('event' in hostEvent) onTaskEvent(hostEvent.event);
  });

  let stopped: Promise<void> | null = null;
  const link = createLinkServer({
    commands: supervisor,
    defaultMaxRunningAgents: config.maxRunningAgents,
    models: () => models.list(),
    transcriptRetention: async () =>
      readTranscriptRetention(
        await namedConfigDirs(accounts, config.defaultClaudeConfigDir, logger),
      ),
    entries: (agentId, after) => transcripts.listEntries(agentId, after),
    transcripts,
    slashCommands: (cwd, account) => slashCommands.list(cwd, account),
    summarize: (input) => runtime.summarize(input),
    taskEvent: (hostEvent) => {
      if ('event' in hostEvent) onTaskEvent(hostEvent.event);
      else if (hostEvent.board.type === 'settings.changed') onSettingsChanged();
    },
    catchupRefresh: (taskId) => catchups.refresh(taskId),
    ...(options.onRestart && {
      restart: () => {
        const onRestart = options.onRestart;
        logger.info('restarting; agent workers keep running');
        void (stopped ??= stop(true)).then(
          () => onRestart?.(),
          (err: unknown) => {
            logger.error({ err }, 'stopping for the restart failed');
            onRestart?.();
          },
        );
      },
    }),
    liveAgents: () => supervisor.live,
    preRunnerWorkers: (stopIdle) => supervisor.preRunnerWorkers(stopIdle),
    rewind,
    forkTranscript: async (agentId) => {
      const machineId = remote ? (await repos.agents.machineOf([agentId])).get(agentId) : null;
      // A fork of a machine's agent is written where its session files are: on the machine.
      if (remote && machineId) await remote.fork(machineId, agentId);
      else await forkTranscript(agentId);
    },
    ...(runner && {
      runner: runnerRoutes({
        workers: runnerWorkers,
        tx,
        clock: systemClock,
        forkTranscript,
        rewind: makeRewind({
          repos,
          records,
          clock: systemClock,
          configDirs,
          transcript: (agentId) => localTranscripts.listAll(agentId),
          forker: childProcessForker,
          stopWorker: (agentId) => runnerWorkers.stopAndWait(agentId),
          logger,
        }),
        logger,
      }),
    }),
    bus,
    logger,
  });
  await listenOnSocket(link.server, config.socketPath);
  logger.info(
    {
      socket: config.socketPath,
      workers: config.agentSocketsDir,
      workerMode: config.workerMode,
      db: databaseLabel(config.database),
      claude: config.claudeBin,
    },
    'agent host listening',
  );

  // Reads merge archived rows correctly while this runs, so it need not hold up the link.
  background.push(
    pruneLegacyEntries(
      { repos, tx, transcripts: localTranscripts, logger },
      async (agentId) => (await repos.agents.machineOf([agentId])).get(agentId) != null,
    ).then(
      (pruned) => {
        if (pruned.agents > 0) logger.info(pruned, 'pruned archived transcript rows');
      },
      (err: unknown) => {
        logger.error({ err }, 'pruning archived transcript rows failed');
      },
    ),
    runner
      ? Promise.resolve()
      : backfillTaskStates({
          repos,
          tasks: useCases.tasks,
          configDirs,
          clock: systemClock,
          logger,
        }).catch((err: unknown) => {
          logger.error({ err }, 'filling empty task states failed');
        }),
  );

  /** `keepWorkers`: in-process workers go on too (a restart in a test that shares the process). */
  const stop = async (keepWorkers = false): Promise<void> => {
    stopping = true;
    const closed = new Promise<void>((resolve) => {
      link.server.close(() => {
        resolve();
      });
    });
    link.endStreams();
    link.server.closeIdleConnections();
    handoffs.close();
    const guardClosed = Promise.all([guard.close(), sampler.close()]);
    taskRuntime.close();
    const autoAccountClosed = autoAccount.close();
    stopRouting();
    router.close();
    supervisor.close();
    void mcp?.close();
    try {
      if (!keepWorkers) await inProcess?.shutdown('Interrupted: agent host stopped.');
      await closed;
      await outboxReader.close();
      await Promise.all([...background, autoAccountClosed, guardClosed, limitsRead]);
      if (!options.database) await db.destroy();
    } finally {
      try {
        unlinkSync(config.socketPath);
      } catch {
        // The server removed it on close.
      }
    }
  };
  return {
    stop: () => (stopped ??= stop()),
    inProcessWorkers: inProcess?.workers ?? new Map(),
  };
};
