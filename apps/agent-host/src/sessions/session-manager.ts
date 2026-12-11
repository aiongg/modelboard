import { setTimeout as delay } from 'node:timers/promises';
import { MARK_KINDS, NotFoundError } from '@modelboard/core';
import type { AccountDirectory, Clock, Repositories } from '@modelboard/core';
import { AGENT_TITLE_MAX, DEFAULT_AGENT_TITLE } from '@modelboard/shared';
import type {
  AccountName,
  AgentContext,
  AgentEntry,
  AgentId,
  AgentUsage,
  Effort,
  EntryId,
  InternalMessageInput,
  PermissionRequestId,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type {
  AgentRuntime,
  HostTool,
  PermissionAsk,
  RuntimeOutput,
  RuntimeSession,
  TurnResultContent,
} from '../runtime/agent-runtime.ts';
import type { AgentRecords } from './agent-records.ts';
import { SessionFileIndex } from '../runtime/session-file.ts';
import type { PermissionBroker } from './permission-broker.ts';
import { anchorAtEnd } from './session-files.ts';
import type { CurrentSession, MarkAnchor, SessionFiles } from './session-files.ts';
import { mergeTranscript, toTranscriptMark } from './transcript-merge.ts';
import { ensureTranscript, transcriptPath } from './transcripts.ts';
import type { TurnSlotSource } from './turn-slots.ts';

/** How long an interrupted turn may take to wind down before its session is closed. */
const INTERRUPT_GRACE_MS = 10_000;
const SHUTDOWN_GRACE_MS = 10_000;
/** Claude Code writes lines shortly after it reports them; how long a turn end waits for them. */
const CONFIRM_ATTEMPTS = 10;
const CONFIRM_RETRY_MS = 100;

const MARK_KIND_SET: ReadonlySet<string> = new Set(MARK_KINDS);

export interface SessionManagerDeps {
  runtime: AgentRuntime;
  records: AgentRecords;
  broker: PermissionBroker;
  repos: Repositories;
  /** Finds the agent's current session file when the manager first sees the agent. */
  files: SessionFiles;
  accounts: AccountDirectory;
  slots: TurnSlotSource;
  clock: Clock;
  logger: Logger;
  idleTimeoutMs: number;
  /** Config directory of agents without an account. */
  defaultConfigDir: string;
  systemPromptAppend: string;
  /** In-process tools for an agent's sessions, bound to that agent. */
  toolsFor: (agentId: AgentId) => HostTool[];
}

interface RunConfig {
  model: string;
  effort: Effort;
  account: AccountName | null;
}

/** Identifies one opened session; its hooks may still fire after it was replaced. */
interface SessionMarker {
  sessionId: string | null;
  /** Where the session writes its file. */
  configDir: string;
  cwd: string;
}

interface PendingMessage {
  id: EntryId;
  text: string;
}

interface Live {
  session: RuntimeSession;
  marker: SessionMarker;
}

interface TurnOutcome {
  /** The session failed or ended during the turn. */
  error: Error | null;
  result: TurnResultContent | null;
}

/** What the host knows about one agent while it runs. */
class AgentState {
  pending: PendingMessage[] = [];
  phase: 'idle' | 'waiting' | 'running' = 'idle';
  looping: Promise<void> | null = null;
  live: Live | null = null;
  /** Config the agent last ran with, to tell what a reload changed. */
  known: RunConfig | null = null;
  cancelWait: (() => void) | null = null;
  finishTurn: ((outcome: TurnOutcome) => void) | null = null;
  interrupted = false;
  /** A title request is in flight. */
  titling = false;
  restartAfterTurn = false;
  idleTimer: NodeJS.Timeout | null = null;
  /** Background tasks the live session reports running; they die with the session. */
  tasks = new Set<string>();
  /** Set up once: the current session file found and the agent tracked in the records. */
  ready: Promise<void> | null = null;
  /** The Claude session the agent is in and its file, to confirm live entries against. */
  session: CurrentSession = { ordinal: null, index: null };
  /** The messages of the latest prompt, which a new session claims. */
  sentIds: EntryId[] = [];
  confirming: Promise<void> = Promise.resolve();
}

/** The file holds the entry as the worker last published it. */
const inFile = (index: SessionFileIndex, entry: AgentEntry): boolean => {
  const found = index.entry(entry.id)?.entry;
  if (!found) return false;
  return !(
    entry.kind === 'tool_call' &&
    entry.result !== null &&
    found.kind === 'tool_call' &&
    found.result === null
  );
};

const toError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

const addUsage = (total: AgentUsage, turn: TurnResultContent): AgentUsage => ({
  inputTokens: total.inputTokens + turn.usage.inputTokens,
  outputTokens: total.outputTokens + turn.usage.outputTokens,
  cacheReadTokens: total.cacheReadTokens + turn.usage.cacheReadTokens,
  cacheWriteTokens: total.cacheWriteTokens + turn.usage.cacheWriteTokens,
  costUsd: total.costUsd + turn.costUsd,
});

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/**
 * Runs agents: one live session per active agent, kept open between turns until it has been
 * idle for `idleTimeoutMs`, then resumed by Claude session id. Messages that arrive while a
 * turn runs wait and go together as the next turn. At most `slots` turns run at once; the
 * rest are `queued`.
 */
export class SessionManager {
  readonly #d: SessionManagerDeps;
  readonly #states = new Map<AgentId, AgentState>();
  readonly #seenMessages = new Set<string>();
  #closing = false;

  constructor(deps: SessionManagerDeps) {
    this.#d = deps;
  }

  async sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void> {
    const { records, repos } = this.#d;
    const entryId = input.messageId as string as EntryId;
    const agent = await records.get(agentId);
    if (this.#seenMessages.has(entryId) || (await repos.marks.findById(entryId))) return;
    this.#seenMessages.add(entryId);
    const state = this.#state(agentId, agent);
    try {
      await this.#ready(agentId, state);
      await records.writeMark(agentId, {
        id: entryId,
        kind: 'user_message',
        text: input.text,
        source: input.source,
      });
    } catch (err) {
      // Not stored: a retry must go through.
      this.#seenMessages.delete(entryId);
      throw err;
    }
    if (this.#closing) return;
    state.pending.push({ id: entryId, text: input.text });
    state.looping ??= this.#loop(agentId, state);
  }

  async interrupt(agentId: AgentId): Promise<void> {
    await this.#d.records.get(agentId);
    const state = this.#states.get(agentId);
    if (!state) return;
    const dropped = state.pending.splice(0).length;
    const unsent = dropped > 0 ? ` ${plural(dropped, 'queued message')} not sent.` : '';
    if (state.phase === 'waiting') {
      state.cancelWait?.();
      await this.#notice(agentId, state, `Stopped before it started.${unsent}`);
    } else if (state.phase === 'running') {
      await this.#interruptTurn(agentId, state, 'The user interrupted the turn.');
      await this.#notice(agentId, state, `Interrupted.${unsent}`);
    }
  }

  /** The agent's window was closed: end its turn and its session. */
  async stop(agentId: AgentId): Promise<void> {
    await this.#d.records.get(agentId);
    const state = this.#states.get(agentId);
    if (!state) return;
    state.pending = [];
    const wasActive = state.phase !== 'idle';
    state.cancelWait?.();
    if (state.phase === 'running') {
      state.interrupted = true;
      this.#d.broker.denyAll(agentId, 'The agent was stopped.');
    }
    this.#closeLive(state);
    if (wasActive) await this.#notice(agentId, state, 'Stopped: the window was closed.');
  }

  /** The agent row's model, effort or account changed. */
  async reloadConfig(agentId: AgentId): Promise<void> {
    const { records, logger } = this.#d;
    const agent = await records.get(agentId);
    const state = this.#state(agentId);
    await this.#ready(agentId, state);
    const before = state.known;
    state.known = { model: agent.model, effort: agent.effort, account: agent.account };
    if (before === null) return;
    const live = state.live;
    if (agent.model !== before.model) {
      await this.#notice(agentId, state, `Model changed to ${agent.model}.`);
      if (live) {
        await live.session.setModel(agent.model).catch((err: unknown) => {
          logger.warn({ err, agentId }, 'setModel failed; the session restarts');
          state.restartAfterTurn = true;
        });
      }
    }
    const changes: string[] = [];
    if (agent.effort !== before.effort) changes.push(`Effort changed to ${agent.effort}.`);
    if (agent.account !== before.account) {
      changes.push(`Account changed to ${agent.account ?? 'the default account'}.`);
    }
    if (changes.length > 0) {
      await this.#notice(agentId, state, changes.join(' '));
      state.restartAfterTurn = true;
    }
    if (state.restartAfterTurn && state.phase === 'idle') {
      state.restartAfterTurn = false;
      this.#closeLive(state);
    }
  }

  decidePermission(
    agentId: AgentId,
    requestId: PermissionRequestId,
    decision: 'allow' | 'deny',
    message?: string,
  ): boolean {
    return this.#d.broker.decide(agentId, requestId, decision, message);
  }

  /** True while the agent has a turn, queued messages or an open session. */
  isActive(agentId: AgentId): boolean {
    const state = this.#states.get(agentId);
    if (!state) return false;
    return (
      state.phase !== 'idle' ||
      state.pending.length > 0 ||
      state.looping !== null ||
      state.live !== null
    );
  }

  /** Where the agent's turn stands: waiting for a slot, running, or neither. */
  phase(agentId: AgentId): 'idle' | 'queued' | 'running' {
    const phase = this.#states.get(agentId)?.phase ?? 'idle';
    return phase === 'waiting' ? 'queued' : phase;
  }

  /**
   * Interrupts running turns, drops queued ones and closes every session; `notice` goes into the
   * transcript of each interrupted turn.
   */
  async shutdown(notice: string): Promise<void> {
    this.#closing = true;
    const { records, logger } = this.#d;
    for (const [agentId, state] of this.#states) {
      state.pending = [];
      state.cancelWait?.();
      if (state.phase === 'running') {
        await records.notice(agentId, notice).catch((err: unknown) => {
          logger.error({ err, agentId }, 'writing the stop notice failed');
        });
        void this.#interruptTurn(agentId, state, 'The agent is stopping.');
      }
    }
    const loops = [...this.#states.values()].flatMap((s) => (s.looping ? [s.looping] : []));
    await Promise.race([
      Promise.all(loops),
      new Promise((resolve) => setTimeout(resolve, SHUTDOWN_GRACE_MS).unref()),
    ]);
    for (const state of this.#states.values()) this.#closeLive(state);
    await records.flush();
  }

  #state(agentId: AgentId, agent?: RunConfig): AgentState {
    let state = this.#states.get(agentId);
    if (!state) {
      state = new AgentState();
      this.#states.set(agentId, state);
    }
    if (agent && state.known === null) {
      state.known = { model: agent.model, effort: agent.effort, account: agent.account };
    }
    return state;
  }

  /** Tracks the agent from the end of its current session file, once. */
  async #ready(agentId: AgentId, state: AgentState): Promise<void> {
    state.ready ??= (async () => {
      const session = await this.#d.files.current(agentId);
      state.session = session;
      this.#d.records.track(agentId, anchorAtEnd(session));
    })().catch((err: unknown) => {
      state.ready = null;
      throw err;
    });
    await state.ready;
  }

  async #notice(agentId: AgentId, state: AgentState, text: string): Promise<void> {
    await this.#d.records.notice(agentId, text);
    this.#scheduleConfirm(agentId, state);
  }

  async #loop(agentId: AgentId, state: AgentState): Promise<void> {
    const { records, slots, logger } = this.#d;
    try {
      while (state.pending.length > 0 && !this.#closing) {
        state.phase = 'waiting';
        state.interrupted = false;
        this.#clearIdle(state);
        const slot = await slots.acquire();
        state.cancelWait = slot.cancel;
        // Interrupted while the request was on its way.
        if (state.pending.length === 0) slot.cancel();
        if (!slot.immediate) await records.setStatus(agentId, 'queued');
        const granted = await slot.granted;
        state.cancelWait = null;
        if (!granted || state.pending.length === 0) {
          if (granted) slots.release();
          state.phase = 'idle';
          await records.setStatus(agentId, 'idle');
          continue;
        }
        state.phase = 'running';
        let outcome: TurnOutcome;
        try {
          await records.setStatus(agentId, 'running');
          if (state.restartAfterTurn) {
            state.restartAfterTurn = false;
            this.#closeLive(state);
          }
          const live = await this.#ensureLive(agentId, state);
          const done = new Promise<TurnOutcome>((resolve) => {
            state.finishTurn = resolve;
          });
          const batch = state.pending.splice(0);
          const ids = batch.map((m) => m.id);
          const texts = batch.map((m) => m.text);
          // The prompt's line in the session file takes the first message's id as its uuid.
          const lineUuid = ids[0];
          if (lineUuid === undefined) throw new Error('No message to send');
          await records.placeUserMessages(agentId, ids, lineUuid);
          state.sentIds = ids;
          live.session.send({ uuid: lineUuid, texts });
          void this.#titleIfUntitled(agentId, state, live.session, texts.join('\n\n'));
          outcome = await done;
        } catch (err) {
          state.pending = [];
          outcome = { error: toError(err), result: null };
        } finally {
          slots.release();
          state.phase = 'idle';
        }
        await this.#afterTurn(agentId, state, outcome).catch((err: unknown) => {
          logger.error({ err, agentId }, 'recording the end of a turn failed');
        });
      }
    } finally {
      state.looping = null;
      // A message that arrived after the last check starts a new loop.
      if (state.pending.length > 0 && !this.#closing) state.looping = this.#loop(agentId, state);
    }
  }

  /**
   * Names a still-untitled agent after its message; the turn never waits for it. Without a result
   * the next message tries again. An open session keeps the worker up until the title arrives, and
   * closing it ends the request.
   */
  async #titleIfUntitled(
    agentId: AgentId,
    state: AgentState,
    session: RuntimeSession,
    text: string,
  ): Promise<void> {
    if (state.titling) return;
    state.titling = true;
    const { records, logger } = this.#d;
    try {
      if ((await records.get(agentId)).title !== DEFAULT_AGENT_TITLE) return;
      const generated = await session.generateTitle(text);
      const title = generated?.trim().slice(0, AGENT_TITLE_MAX).trim();
      if (title) await records.setTitleIfDefault(agentId, title);
    } catch (err) {
      logger.warn({ err, agentId }, 'titling the agent failed');
    } finally {
      state.titling = false;
    }
  }

  async #afterTurn(agentId: AgentId, state: AgentState, outcome: TurnOutcome): Promise<void> {
    const { records, logger, clock } = this.#d;
    let context: AgentContext | null = null;
    if (outcome.error) {
      logger.warn({ err: outcome.error, agentId }, 'turn failed');
      this.#closeLive(state);
      await records.notice(agentId, `The turn failed: ${outcome.error.message}`);
    } else if (state.live) {
      context = await state.live.session.contextUsage().catch((err: unknown) => {
        logger.warn({ err, agentId }, 'reading context usage failed');
        return null;
      });
    }
    const failed =
      outcome.error !== null || (outcome.result?.isError === true && !state.interrupted);
    const result = outcome.result;
    await records.updateRuntime(agentId, (agent) => ({
      status: failed ? 'error' : 'idle',
      lastActivityAt: clock.now(),
      ...(context !== null && { context }),
      ...(result !== null && { usage: addUsage(agent.usage, result) }),
    }));
    if (state.restartAfterTurn) {
      state.restartAfterTurn = false;
      this.#closeLive(state);
    }
    this.#armIdle(agentId, state);
    this.#scheduleConfirm(agentId, state);
  }

  #scheduleConfirm(agentId: AgentId, state: AgentState): void {
    state.confirming = state.confirming
      .then(() => this.#confirm(agentId, state))
      .catch((err: unknown) => {
        this.#d.logger.warn({ err, agentId }, 'confirming live entries failed');
      });
  }

  /**
   * Matches the live tail to the session file: entries the file now holds move to their final
   * seqs (published as `agent.rekeyed`) and leave the tail, and user messages the file holds
   * drop their stored text.
   */
  async #confirm(agentId: AgentId, state: AgentState): Promise<void> {
    const { records, repos } = this.#d;
    const { ordinal, index } = state.session;
    if (ordinal === null || index === null) return;
    // Let queued writes land first.
    await records.serial(agentId, () => Promise.resolve());
    for (let attempt = 1; ; attempt++) {
      await index.update();
      const waiting = records
        .liveEntries(agentId)
        .some((e) => !MARK_KIND_SET.has(e.kind) && !inFile(index, e));
      if (!waiting || !index.exists || attempt >= CONFIRM_ATTEMPTS) break;
      await delay(CONFIRM_RETRY_MS);
    }
    const marks = await repos.marks.listByAgent(agentId);
    const perLine = new Map<string, number>();
    for (const m of marks) {
      if (m.claudeUuid !== null) perLine.set(m.claudeUuid, (perLine.get(m.claudeUuid) ?? 0) + 1);
    }
    const held = marks.filter((m) => {
      if (m.kind !== 'user_message' || m.claudeUuid === null || !('text' in m.data)) return false;
      const line = index.userLine(m.claudeUuid);
      // A plain-text line carrying several messages holds them joined: keep each one's text.
      return (
        line !== undefined &&
        line.blocks[m.blockIndex ?? 0] !== undefined &&
        (!line.isString || perLine.get(m.claudeUuid) === 1)
      );
    });
    await Promise.all(held.map((m) => repos.marks.clearText(m.id)));
    const merged = mergeTranscript({
      agentId,
      bands: [{ ordinal, file: index }],
      marks: marks.map(toTranscriptMark),
      live: records.liveEntries(agentId),
    });
    const keys = new Map<string, number>(merged.map((e) => [e.id, e.seq]));
    await records.rekey(agentId, keys, (e) => MARK_KIND_SET.has(e.kind) || inFile(index, e));
  }

  async #ensureLive(agentId: AgentId, state: AgentState): Promise<Live> {
    if (state.live) return state.live;
    const { records, repos, accounts, runtime, broker, defaultConfigDir } = this.#d;
    const agent = await records.get(agentId);
    const workspace = await repos.workspaces.findById(agent.workspaceId);
    if (!workspace) throw new NotFoundError('workspace', agent.workspaceId);
    const configDir = agent.account === null ? null : await accounts.configDir(agent.account);
    const targetDir = configDir ?? defaultConfigDir;
    let resume = agent.claudeSessionId;
    if (resume !== null) {
      const sessions = await repos.sessions.listByAgent(agentId);
      const found = await ensureTranscript(
        resume,
        workspace.path,
        targetDir,
        await this.#configDirs(),
        sessions.find((s) => s.claudeSessionId === resume)?.configDir ?? null,
      );
      if (found) {
        await this.#enterSession(agentId, state, resume, targetDir, workspace.path);
      } else {
        await records.notice(agentId, 'The earlier conversation was not found; starting anew.');
        resume = null;
      }
    }
    state.known = { model: agent.model, effort: agent.effort, account: agent.account };
    const marker: SessionMarker = { sessionId: resume, configDir: targetDir, cwd: workspace.path };
    const session = runtime.openSession(
      {
        cwd: workspace.path,
        model: agent.model,
        effort: agent.effort,
        resume,
        configDir,
        systemPromptAppend: this.#d.systemPromptAppend,
        tools: this.#d.toolsFor(agentId),
        usageBaseline: resume === null ? null : agent.usage,
        canUseTool: (ask) => broker.request(agentId, ask, this.#permissionAnchor(agentId, ask)),
      },
      {
        onOutput: (output) => {
          this.#onOutput(agentId, state, marker, output);
        },
        onEnd: (error) => {
          this.#onEnd(agentId, state, marker, error);
        },
      },
    );
    const live: Live = { session, marker };
    state.live = live;
    return live;
  }

  /**
   * The agent's session is `sessionId`, written under `configDir`: recorded with that dir, its
   * file indexed, and marks from now on in its band.
   */
  async #enterSession(
    agentId: AgentId,
    state: AgentState,
    sessionId: string,
    configDir: string,
    cwd: string,
  ): Promise<number> {
    const { repos, records, clock, logger } = this.#d;
    const row = await repos.sessions.upsert(agentId, sessionId, clock.now(), configDir);
    if (row.configDir !== configDir) {
      await repos.sessions.setConfigDir(agentId, row.ordinal, configDir);
    }
    const path = transcriptPath(configDir, cwd, sessionId);
    let { index } = state.session;
    if (index?.path !== path || state.session.ordinal !== row.ordinal) {
      index = new SessionFileIndex(path, logger);
      await index.update().catch((err: unknown) => {
        logger.warn({ err, agentId, path }, 'reading the session file failed');
      });
      state.session = { ordinal: row.ordinal, index };
    }
    records.setAnchor(agentId, {
      sessionOrdinal: row.ordinal,
      afterEntryId: records.anchor(agentId)?.afterEntryId ?? index.lastEntryId,
    });
    return row.ordinal;
  }

  /** A main-thread tool call's request shows right after the call; others after the last entry. */
  #permissionAnchor(agentId: AgentId, ask: PermissionAsk): MarkAnchor | undefined {
    const at = this.#d.records.anchor(agentId);
    if (ask.toolUseId === null || ask.subagentId !== null) return at;
    return { sessionOrdinal: at?.sessionOrdinal ?? null, afterEntryId: ask.toolUseId as EntryId };
  }

  /** Every Claude config directory a transcript may be in. */
  async #configDirs(): Promise<string[]> {
    const { accounts, defaultConfigDir, logger } = this.#d;
    try {
      const list = await accounts.list();
      const dirs = await Promise.all(list.map((a) => accounts.configDir(a.name)));
      return [defaultConfigDir, ...dirs];
    } catch (err) {
      logger.warn({ err }, 'listing accounts failed');
      return [defaultConfigDir];
    }
  }

  #onOutput(
    agentId: AgentId,
    state: AgentState,
    marker: SessionMarker,
    output: RuntimeOutput,
  ): void {
    const { records, logger } = this.#d;
    const fail = (err: unknown): void => {
      logger.error({ err, agentId }, 'recording session output failed');
    };
    switch (output.type) {
      case 'session':
        if (marker.sessionId === output.sessionId) return;
        marker.sessionId = output.sessionId;
        records.updateRuntime(agentId, () => ({ claudeSessionId: output.sessionId })).catch(fail);
        // Later writes wait, so they land in the new session's band.
        records
          .serial(agentId, async () => {
            const sessionId = output.sessionId;
            const ordinal = await this.#enterSession(
              agentId,
              state,
              sessionId,
              marker.configDir,
              marker.cwd,
            );
            await Promise.all(
              state.sentIds.map((id) => this.#d.repos.marks.update(id, { sessionOrdinal: ordinal })),
            );
          })
          .catch(fail);
        return;
      case 'entry':
        // Subagent steps belong in the subagent's own conversation, not in this transcript.
        if (output.thread !== undefined) return;
        records.publishEntry(agentId, output.entry).catch(fail);
        return;
      case 'delta':
        records.delta(agentId, output.entryId, output.kind, output.text);
        return;
      case 'turn_end':
        void records
          .writeMark(agentId, output.entry)
          .catch(fail)
          .finally(() => {
            this.#finish(state, { error: null, result: output.entry });
          });
        return;
      case 'task':
        if (state.live?.marker !== marker) return;
        if (output.running) {
          state.tasks.add(output.taskId);
        } else if (state.tasks.delete(output.taskId) && state.tasks.size === 0) {
          if (state.phase === 'idle') this.#armIdle(agentId, state);
        }
        return;
    }
  }

  #onEnd(agentId: AgentId, state: AgentState, marker: SessionMarker, error: Error | null): void {
    if (state.live?.marker === marker) {
      state.live = null;
      state.tasks.clear();
      this.#clearIdle(state);
    }
    if (error) this.#d.logger.warn({ err: error, agentId }, 'session ended');
    // Let the session's last writes land before the turn is closed.
    void this.#d.records
      .serial(agentId, () => Promise.resolve())
      .finally(() => {
        this.#finish(state, { error, result: null });
      });
  }

  #finish(state: AgentState, outcome: TurnOutcome): void {
    const finish = state.finishTurn;
    state.finishTurn = null;
    finish?.(outcome);
  }

  async #interruptTurn(agentId: AgentId, state: AgentState, reason: string): Promise<void> {
    state.interrupted = true;
    this.#d.broker.denyAll(agentId, reason);
    const live = state.live;
    if (!live) return;
    const timer = setTimeout(() => {
      if (state.live === live && state.phase === 'running') this.#closeLive(state);
    }, INTERRUPT_GRACE_MS);
    timer.unref();
    await live.session.interrupt().catch((err: unknown) => {
      this.#d.logger.warn({ err, agentId }, 'interrupt failed; closing the session');
      this.#closeLive(state);
    });
  }

  #closeLive(state: AgentState): void {
    this.#clearIdle(state);
    const live = state.live;
    if (!live) return;
    state.live = null;
    state.tasks.clear();
    live.session.close();
  }

  #armIdle(agentId: AgentId, state: AgentState): void {
    this.#clearIdle(state);
    if (!state.live) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = null;
      // Closing the session would kill its background tasks; the last task's end re-arms this.
      if (state.phase !== 'idle' || state.tasks.size > 0) return;
      this.#d.logger.debug({ agentId }, 'closing idle session');
      this.#closeLive(state);
    }, this.#d.idleTimeoutMs);
    state.idleTimer.unref();
  }

  #clearIdle(state: AgentState): void {
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}
