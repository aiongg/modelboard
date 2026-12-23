import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer, connect } from 'node:net';
import type { AddressInfo, Server, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, createRepositories } from '@modelboard/core';
import type { AppDatabase } from '@modelboard/core';
import { internalPaths, newAgentId, newMessageId, newProjectId } from '@modelboard/shared';
import type {
  AgentId,
  CreateAgentResponse,
  CreatePairingCodeResponse,
  EntryId,
  HubLinkStatus,
  ListMachinesResponse,
  ProjectId,
  ProjectResponse,
  WorkerTaskSignal,
} from '@modelboard/shared';
import { pino } from 'pino';
import type { Logger } from 'pino';
import { vi } from 'vitest';
import { loadConfig as loadHostConfig } from '../../agent-host/src/config.ts';
import { startAgentHost } from '../../agent-host/src/start.ts';
import type { AgentHost, StartAgentHostOptions } from '../../agent-host/src/start.ts';
import type { FakeSession } from '../../agent-host/test/fakes.ts';
import { FakeRuntime } from '../../agent-host/test/fakes.ts';
import { loadConfig } from '../src/config.ts';
import { startServer } from '../src/start.ts';
import type { ServerInstance } from '../src/start.ts';

/**
 * Two complete instances in this process, a hub and a machine paired to it over a real link:
 * each has its own scratch SQLite database, sockets and API, and an agent host whose workers
 * run in process on a FakeRuntime. The machine reaches the hub through a TCP proxy, so a test
 * can cut the link without stopping either side.
 *
 * Logs are silent; `TWO_BOARDS_LOG=debug` prints them, each line tagged with its board.
 */

/**
 * Every test that imports this file starts two boards inside the test, and each wait below
 * allows for a busy box. Vitest's 5 s default test timeout is shorter than start-up plus one
 * wait there, so the limits are raised for the importing file; the waits still fail first.
 */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const WAIT_MS = 15_000;

/** Polls `check` until it returns a value other than undefined or false, or fails after `ms`. */
export const until = async <T>(
  what: string,
  check: () => T | undefined | false | Promise<T | undefined | false>,
  ms = WAIT_MS,
): Promise<T> => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

export type BoardName = 'hub' | 'machine';

export interface Board {
  readonly name: BoardName;
  /** Scratch folder: the database, sockets, paired-machines.json or hub-link.json. */
  readonly dir: string;
  /** The instance's one connection, shared by its API, host and workers. */
  readonly database: AppDatabase;
  readonly repos: ReturnType<typeof createRepositories>;
  /** Kept across host restarts, so a test can drive sessions a new host adopted. */
  readonly runtime: FakeRuntime;
  /** The API's address. The port changes when the API restarts. */
  url(): string;
  /** A JSON request to the API; fails unless the status is `expect`. */
  call<T>(method: string, path: string, body?: unknown, expect?: number): Promise<T>;
  restartApi(): Promise<void>;
  restartHost(): Promise<void>;
  /** As a deploy does: the workers run on, and the new host adopts them. */
  restartHostOnly(): Promise<void>;
  /** The workers this board's host runs in process, by agent. */
  workers(): ReadonlyMap<AgentId, { shutdown(notice: string): Promise<void> }>;
  /** `worker_exited` ops this board's host applied from a machine, oldest first. */
  readonly workerExits: { agentId: AgentId; denied: string[] }[];
  readonly taskSignals: { agentId: AgentId; signal: WorkerTaskSignal }[];
  /** Puts the board's host in runner mode (writes the mode file) and restarts it. */
  enterRunnerMode(): Promise<void>;
  /**
   * Protocol versions in-process workers report, by agent, to stand in for workers of earlier
   * releases. Read when a worker starts.
   */
  readonly workerProtocols: Map<AgentId, number>;
  /**
   * Holds the restart a switch of mode asks for (`POST /api/runner/switch`) until the returned
   * function is called. The host has stopped by then; the API waits.
   */
  holdRestart(): () => void;
  /** The restart a switch asked for, as the service manager would do it; resolves once both run. */
  restarted(): Promise<void>;
}

export interface TwoBoards {
  hub: Board;
  machine: Board;
  /** The machine's id in the hub's registry. */
  machineId: string;
  /** Closes the link's TCP connections and refuses new ones until `restoreLink`. */
  cutLink(): void;
  restoreLink(): void;
  /**
   * Sets the machine's mode in the hub's paired-machines file and restarts the hub's API to read
   * it, then waits for the link.
   */
  setMachineMode(mode: 'instance' | 'moving' | 'runner'): Promise<void>;
  /** Whether the hub lists the machine as online. */
  linkOnline(): Promise<boolean>;
  /** Waits until the hub lists the machine as online. */
  waitForLink(ms?: number): Promise<void>;
  /** Opens a project in a scratch folder and a chat in it, on `board`. */
  newChat(board: Board): Promise<{ projectId: ProjectId; agentId: AgentId }>;
  /**
   * Sends `text` to the agent through the board's API, answers it with `reply` from the fake
   * model, and waits until the agent is idle with the turn counted. Turns on one board run one
   * at a time: the harness finds a new agent's session as the next one its runtime opens.
   */
  runTurn(
    board: Board,
    agentId: AgentId,
    text: string,
    reply?: string,
    /** The board whose host runs the agent's worker; `board` unless the agent is a machine's. */
    runsOn?: Board,
  ): Promise<void>;
  close(): Promise<void>;
}

/** A TCP proxy to whatever port `target` returns, which can drop its connections. */
class LinkProxy {
  readonly #server: Server;
  readonly #sockets = new Set<Socket>();
  #cut = false;

  constructor(target: () => number) {
    this.#server = createServer((client) => {
      if (this.#cut) {
        client.destroy();
        return;
      }
      let port: number;
      try {
        port = target();
      } catch {
        // The hub's API is restarting: the machine redials.
        client.destroy();
        return;
      }
      const upstream = connect(port, '127.0.0.1');
      for (const [socket, other] of [
        [client, upstream],
        [upstream, client],
      ] as const) {
        this.#sockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => {
          this.#sockets.delete(socket);
          other.destroy();
        });
      }
      client.pipe(upstream);
      upstream.pipe(client);
    });
  }

  listen(): Promise<number> {
    return new Promise((resolve) => {
      this.#server.listen(0, '127.0.0.1', () => {
        resolve((this.#server.address() as AddressInfo).port);
      });
    });
  }

  cut(): void {
    this.#cut = true;
    for (const socket of this.#sockets) socket.destroy();
  }

  restore(): void {
    this.#cut = false;
  }

  close(): Promise<void> {
    this.cut();
    return new Promise((resolve) => {
      this.#server.close(() => {
        resolve();
      });
    });
  }
}

/** Environment no instance in a test may take from the developer's own. */
const scratchEnv = (dir: string): Record<string, string> => {
  const missing = join(dir, 'missing');
  return {
    DATABASE_PATH: join(dir, 'db.sqlite'),
    // Short: unix socket paths are limited to about 100 bytes.
    AGENT_HOST_SOCKET: join(dir, 'host.sock'),
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    CLAUDE_BIN: missing,
    CLAUDE_ACCOUNT_CMD: missing,
    CLAUDE_CONFIG_DIR: join(dir, 'claude'),
    GH_BIN: missing,
    QUOTA_DIR: join(dir, 'quota'),
    QUOTA_REFRESH_CMD: missing,
  };
};

class TestBoard implements Board {
  readonly database: AppDatabase;
  readonly repos: ReturnType<typeof createRepositories>;
  readonly runtime = new FakeRuntime();
  readonly workerExits: { agentId: AgentId; denied: string[] }[] = [];
  readonly taskSignals: { agentId: AgentId; signal: WorkerTaskSignal }[] = [];
  readonly workerProtocols = new Map<AgentId, number>();
  /** In-process workers of every host this board ran: a restart leaves them running. */
  readonly #workerSets: ReadonlyMap<AgentId, { shutdown(notice: string): Promise<void> }>[] = [];
  #hold: Promise<void> = Promise.resolve();
  #restart: Promise<void> = Promise.resolve();
  /** Each agent's fake session, once a turn found it. */
  readonly sessions = new Map<AgentId, FakeSession>();
  #api: ServerInstance | null = null;
  #host: AgentHost | null = null;
  readonly #logger: Logger;

  constructor(
    readonly name: BoardName,
    readonly dir: string,
    private readonly outboxRefreshMs?: number,
    private readonly moveNewMachines = false,
    private readonly hostOptions: TwoBoardsOptions['host'] = {},
  ) {
    this.#logger = pino({
      level: process.env['TWO_BOARDS_LOG'] ?? 'silent',
      base: { board: name },
    });
    this.database = createDatabase({ dialect: 'sqlite', path: join(dir, 'db.sqlite') });
    this.repos = createRepositories(this.database.db);
  }

  url(): string {
    if (!this.#api) throw new Error(`The ${this.name} API is not running`);
    return `http://127.0.0.1:${String(this.#api.port)}`;
  }

  async call<T>(method: string, path: string, body?: unknown, expect = 200): Promise<T> {
    const res = await fetch(`${this.url()}${path}`, {
      method,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    const text = await res.text();
    if (res.status !== expect) {
      throw new Error(`${method} ${path} on the ${this.name}: ${String(res.status)} ${text}`);
    }
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  async startHost(): Promise<void> {
    this.#host = await startAgentHost(
      loadHostConfig({
        ...scratchEnv(this.dir),
        AGENT_SOCKETS_DIR: join(this.dir, 'agents'),
        WORKER_MODE: 'inprocess',
        PATH: process.env['PATH'],
      }),
      {
        logger: this.#logger.child({ service: 'host' }),
        database: this.database,
        runtime: this.runtime,
        onTaskSignal: (agentId, signal) => {
          this.taskSignals.push({ agentId, signal });
        },
        onWorkerExited: (agentId, denied) => {
          this.workerExits.push({ agentId, denied });
        },
        inProcessProtocol: (agentId) => this.workerProtocols.get(agentId),
        // The API restarts both, in `#restartBoth`.
        onRestart: () => undefined,
        ...this.hostOptions,
        ...(this.outboxRefreshMs !== undefined && { outboxRefreshMs: this.outboxRefreshMs }),
      },
    );
    this.#workerSets.push(this.#host.inProcessWorkers);
  }

  async startApi(hubLink: {
    retryMs: { min: number; max: number };
    pollMs: number;
  }): Promise<void> {
    this.#api = await startServer(
      {
        ...loadConfig({
          ...scratchEnv(this.dir),
          HOST: '127.0.0.1',
          AUTH_MODE: 'disabled',
          XDG_CONFIG_HOME: join(this.dir, 'config'),
          MODELBOARD_HISTORY_DIR: join(this.dir, 'history'),
          SEARCH_HELPER: 'off',
        }),
        port: 0,
      },
      {
        logger: this.#logger.child({ service: 'api' }),
        database: this.database,
        selfUpdate: false,
        moveNewMachines: this.moveNewMachines,
        hubLink,
        restart: () => {
          this.#restart = this.#restartBoth();
        },
      },
    );
  }

  /** What launchd or systemd does after both services exit with 75: start them again. */
  async #restartBoth(): Promise<void> {
    await this.#hold;
    await this.stopApi();
    // It stopped itself on the restart command; this waits for that.
    await this.stopHost();
    await this.startHost();
    await this.startApi(this.#hubLink);
  }

  holdRestart(): () => void {
    let release = (): void => undefined;
    this.#hold = new Promise((resolve) => {
      release = resolve;
    });
    return release;
  }

  restarted(): Promise<void> {
    return this.#restart;
  }

  #hubLink = { retryMs: { min: 10, max: 200 }, pollMs: 50 };

  async start(): Promise<void> {
    await this.startHost();
    await this.startApi(this.#hubLink);
  }

  async stopApi(): Promise<void> {
    const api = this.#api;
    this.#api = null;
    await api?.stop();
  }

  async stopHost(): Promise<void> {
    const host = this.#host;
    this.#host = null;
    await host?.stop();
  }

  workers(): ReadonlyMap<AgentId, { shutdown(notice: string): Promise<void> }> {
    return this.#host?.inProcessWorkers ?? new Map();
  }

  async enterRunnerMode(): Promise<void> {
    writeFileSync(join(this.dir, 'runner-mode'), '');
    await this.restartHost();
  }

  async restartApi(): Promise<void> {
    await this.stopApi();
    await this.startApi(this.#hubLink);
  }

  async restartHost(): Promise<void> {
    await this.stopHost();
    this.sessions.clear();
    await this.startHost();
  }

  async restartHostOnly(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const socketPath = join(this.dir, 'host.sock');
      const req = request({ socketPath, path: internalPaths.restart(), method: 'POST' }, (res) => {
        res.resume();
        res.on('end', resolve);
      });
      req.on('error', reject);
      req.end('{}');
    });
    // It stops itself on that command; this waits for it.
    await this.stopHost();
    await this.startHost();
  }

  async stop(): Promise<void> {
    await this.#restart.catch(() => undefined);
    await this.stopApi();
    await this.stopHost();
    await Promise.all(
      this.#workerSets.flatMap((set) => [...set.values()].map((w) => w.shutdown('Test over.'))),
    );
    await this.database.db.destroy();
  }
}

export interface TwoBoardsOptions {
  outboxRefreshMs?: number;
  /** Times of both hosts' handoff guard and context readings. */
  host?: Pick<StartAgentHostOptions, 'handoffGuard' | 'contextSampleMs'>;
  /**
   * How the hub takes the new machine: `runner` moves it on its first link, as in production;
   * `instance` (default) leaves it in instance mode for tests that set it up themselves.
   */
  pairing?: 'instance' | 'runner';
  /** Runs on the machine before it pairs, as on a computer that already ran Modelboard. */
  beforePair?: (machine: Board) => Promise<void>;
}

export const startTwoBoards = async (options: TwoBoardsOptions = {}): Promise<TwoBoards> => {
  const root = mkdtempSync(join(tmpdir(), 'mb-2b-'));
  const boards: TestBoard[] = [];
  let proxy: LinkProxy | null = null;
  const close = async (): Promise<void> => {
    await proxy?.close();
    // The machine first, so it does not dial a hub that is going away.
    for (const board of boards.reverse()) await board.stop();
    rmSync(root, { recursive: true, force: true });
  };
  try {
    const make = async (name: BoardName): Promise<TestBoard> => {
      const dir = join(root, name === 'hub' ? 'h' : 'm');
      mkdirSync(dir);
      const board = new TestBoard(
        name,
        dir,
        options.outboxRefreshMs,
        name === 'hub' && options.pairing === 'runner',
        options.host,
      );
      boards.push(board);
      await board.start();
      return board;
    };
    const hub = await make('hub');
    const machine = await make('machine');
    proxy = new LinkProxy(() => Number(new URL(hub.url()).port));
    const proxyPort = await proxy.listen();
    const link = proxy;
    await options.beforePair?.(machine);

    const { code } = await hub.call<CreatePairingCodeResponse>(
      'POST',
      '/api/pairing-codes',
      {},
      201,
    );
    const status = await machine.call<HubLinkStatus>('PUT', '/api/hub', {
      url: `http://127.0.0.1:${String(proxyPort)}`,
      code,
      name: 'Machine',
    });
    const { machineId } = status;
    if (status.state !== 'online' || machineId === null) {
      throw new Error(`Pairing failed: ${JSON.stringify(status)}`);
    }

    const linkOnline = async (): Promise<boolean> => {
      const { machines } = await hub.call<ListMachinesResponse>('GET', '/api/machines');
      return machines.some((m) => m.id === machineId && m.online);
    };

    const runTurn = async (
      board: Board,
      agentId: AgentId,
      text: string,
      reply = 'done',
      runsOn: Board = board,
    ): Promise<void> => {
      const b = boards.find((candidate) => candidate === board);
      const r = boards.find((candidate) => candidate === runsOn);
      if (!b || !r) throw new Error('Not a board of this harness');
      const before = await b.repos.agents.findById(agentId);
      if (!before) throw new Error(`No agent ${agentId} on the ${b.name}`);
      const opened = r.runtime.sessions.length;
      await b.call(
        'POST',
        `/api/agents/${agentId}/messages`,
        {
          messageId: newMessageId(),
          text,
          attachments: [],
        },
        202,
      );
      const session = await until(`the ${b.name} model to get "${text}"`, () => {
        const known = r.sessions.get(agentId);
        const found = known ?? r.runtime.sessions.slice(opened).find((s) => s.sent.includes(text));
        return found?.sent.includes(text) === true ? found : undefined;
      });
      r.sessions.set(agentId, session);
      session.emit({
        type: 'entry',
        entry: { id: `a:${randomUUID()}` as EntryId, kind: 'assistant_text', text: reply },
      });
      session.endTurn();
      await until(`the ${b.name} agent to finish "${text}"`, async () => {
        const agent = await b.repos.agents.findById(agentId);
        return (
          agent?.status === 'idle' && JSON.stringify(agent.usage) !== JSON.stringify(before.usage)
        );
      });
    };

    return {
      hub,
      machine,
      machineId,
      cutLink: () => {
        link.cut();
      },
      restoreLink: () => {
        link.restore();
      },
      linkOnline,
      setMachineMode: async (mode) => {
        const file = join(hub.dir, 'paired-machines.json');
        const { machines } = JSON.parse(readFileSync(file, 'utf8')) as {
          machines: Record<string, unknown>[];
        };
        writeFileSync(file, JSON.stringify({ machines: machines.map((m) => ({ ...m, mode })) }));
        await hub.restartApi();
        await until('the machine link', linkOnline, 10_000);
      },
      waitForLink: async (ms = WAIT_MS) => {
        await until('the machine link', linkOnline, ms);
      },
      newChat: async (board) => {
        const id = newProjectId();
        const folder = join(board.dir, id.slice(0, 8));
        mkdirSync(folder);
        const { project } = await board.call<ProjectResponse>(
          'POST',
          '/api/projects',
          { id, path: folder },
          201,
        );
        const { agent } = await board.call<CreateAgentResponse>(
          'POST',
          `/api/projects/${project.id}/agents`,
          { agentId: newAgentId() },
          201,
        );
        return { projectId: project.id, agentId: agent.id };
      },
      runTurn,
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
};
