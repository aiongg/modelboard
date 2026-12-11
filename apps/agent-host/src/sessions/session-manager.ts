import { NotFoundError, readAttachments } from '@modelboard/core';
import type {
  AccountDirectory,
  Clock,
  FileSystem,
  GithubSource,
  GitSource,
  Repositories,
} from '@modelboard/core';
import { AGENT_TITLE_MAX, DEFAULT_AGENT_TITLE, isHandoffTurn } from '@modelboard/shared';
import type {
  AccountName,
  Agent,
  AgentContext,
  AgentId,
  AgentUsage,
  Effort,
  EntryId,
  InternalMessageInput,
  PermissionRequestId,
  WorkerHandoffInput,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type {
  AgentRuntime,
  HostTool,
  Prompt,
  RuntimeOutput,
  RuntimeSession,
  TurnResultContent,
} from '../runtime/agent-runtime.ts';
import type { AgentRecords } from './agent-records.ts';
import { joinPrompts, messagePrompt } from './attachments.ts';
import type { PermissionBroker } from './permission-broker.ts';
import { ensureTranscript } from './transcripts.ts';
import type { TurnSlotSource } from './turn-slots.ts';

/** How long an interrupted turn may take to wind down before its session is closed. */
const INTERRUPT_GRACE_MS = 10_000;
const SHUTDOWN_GRACE_MS = 10_000;

export interface SessionManagerDeps {
  runtime: AgentRuntime;
  records: AgentRecords;
  broker: PermissionBroker;
  repos: Repositories;
  /** Reads attached file windows. */
  fs: FileSystem;
  github: GithubSource;
  git: GitSource;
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

/** A stored message waiting for its turn. */
interface PendingMessage {
  /** What the model receives: attached items (with their images), then the text. */
  prompt: Prompt;
  /** What an untitled agent is named after. */
  titleText: string;
  /**
   * An automatic handoff request: always alone, stored as the turn starts, and dropped when a
   * message arrives first or the turn cannot start before `notAfter`.
   */
  handoff?: { entryId: EntryId; notAfter: number };
}

/** What the host knows about one agent while it runs. */
class AgentState {
  pending: PendingMessage[] = [];
  /** Messages are stored one at a time, in the order they arrived. */
  receiving: Promise<void> = Promise.resolve();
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
  /** The live session says it is working: on a turn the loop sent, or on one of its own. */
  busy = false;
  /**
   * The session is working on a turn it started by itself, after a background task finished.
   * Outside the loop's turns, this turn owns the agent's status.
   */
  unprompted = false;
}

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
    const agent = await this.#d.records.get(agentId);
    const state = this.#state(agentId, agent);
    const received = state.receiving.then(() => this.#receive(agent, state, input));
    state.receiving = received.catch(() => undefined);
    await received;
  }

  /** Stores the message with a snapshot of its attachments and queues it for a turn. */
  async #receive(agent: Agent, state: AgentState, input: InternalMessageInput): Promise<void> {
    const { records, repos, fs, github, git } = this.#d;
    const entryId = input.messageId as string as EntryId;
    if (this.#seenMessages.has(entryId) || (await repos.entries.findById(entryId))) return;
    const { snapshots: attachments, images } = await readAttachments(
      { repos, fs, github, git },
      agent.workspaceId,
      input.attachments.map((a) => a.itemId),
    );
    this.#seenMessages.add(entryId);
    await records.appendEntry(agent.id, {
      id: entryId,
      kind: 'user_message',
      text: input.text,
      source: input.source,
      attachments,
      pickup: input.pickup ?? null,
      handoff: false,
    });
    if (this.#closing) return;
    // The chat goes on: a handoff waiting for its turn is moot.
    state.pending = state.pending.filter((m) => !m.handoff);
    const titles = attachments.flatMap(({ item }) => (item ? [item.title] : []));
    state.pending.push({
      prompt: joinPrompts([
        input.pickup?.context ?? '',
        messagePrompt(input.text, attachments, images),
      ]),
      titleText: input.text === '' ? titles.join('\n') : input.text,
    });
    state.looping ??= this.#loop(agent.id, state);
  }

  /**
   * Queues an automatic handoff turn if the agent is still as the host saw it (see
   * `WorkerHandoffInput`) and nothing is open: no turn, queued message, background task or
   * permission request. Returns whether it was queued.
   */
  async handoff(agentId: AgentId, input: WorkerHandoffInput): Promise<boolean> {
    const agent = await this.#d.records.get(agentId);
    const state = this.#state(agentId, agent);
    const queued = state.receiving.then(() => this.#queueHandoff(agent.id, state, input));
    state.receiving = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  async #queueHandoff(
    agentId: AgentId,
    state: AgentState,
    input: WorkerHandoffInput,
  ): Promise<boolean> {
    const { records, clock } = this.#d;
    const notAfter = Date.parse(input.notAfter);
    const quiet = (): boolean =>
      !this.#closing &&
      state.phase === 'idle' &&
      state.pending.length === 0 &&
      state.looping === null &&
      !state.unprompted &&
      !state.busy &&
      state.tasks.size === 0 &&
      Date.parse(clock.now()) < notAfter;
    if (!quiet()) return false;
    const agent = await records.get(agentId);
    if (
      agent.status !== 'idle' ||
      agent.claudeSessionId === null ||
      agent.lastActivityAt !== input.afterActivityAt ||
      isHandoffTurn(agent) ||
      (await this.#d.repos.items.findByAgent(agentId)) === undefined ||
      // The session may have started work of its own meanwhile.
      !quiet()
    ) {
      return false;
    }
    state.pending.push({
      prompt: input.text,
      titleText: '',
      handoff: { entryId: input.messageId as string as EntryId, notAfter },
    });
    state.looping ??= this.#loop(agentId, state);
    return true;
  }

  async interrupt(agentId: AgentId): Promise<void> {
    await this.#d.records.get(agentId);
    const state = this.#states.get(agentId);
    if (!state) return;
    const dropped = state.pending.splice(0).length;
    const unsent = dropped > 0 ? ` ${plural(dropped, 'queued message')} not sent.` : '';
    if (state.phase === 'waiting') {
      state.cancelWait?.();
      await this.#d.records.notice(agentId, `Stopped before it started.${unsent}`);
    } else if (state.phase === 'running' || state.unprompted) {
      await this.#interruptTurn(agentId, state, 'The user interrupted the turn.');
      await this.#d.records.notice(agentId, `Interrupted.${unsent}`);
    }
  }

  /** The agent's window was closed: end its turn and its session. */
  async stop(agentId: AgentId): Promise<void> {
    await this.#d.records.get(agentId);
    const state = this.#states.get(agentId);
    if (!state) return;
    state.pending = [];
    const wasActive = state.phase !== 'idle' || state.unprompted;
    state.cancelWait?.();
    if (state.phase === 'running' || state.unprompted) {
      state.interrupted = true;
      this.#d.broker.denyAll(agentId, 'The agent was stopped.');
    }
    this.#closeLive(agentId, state);
    if (wasActive) await this.#d.records.notice(agentId, 'Stopped: the window was closed.');
  }

  /** The agent row's model, effort or account changed. */
  async reloadConfig(agentId: AgentId): Promise<void> {
    const { records, logger } = this.#d;
    const agent = await records.get(agentId);
    const state = this.#state(agentId);
    const before = state.known;
    state.known = { model: agent.model, effort: agent.effort, account: agent.account };
    if (before === null) return;
    const live = state.live;
    if (agent.model !== before.model) {
      await records.notice(agentId, `Model changed to ${agent.model}.`);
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
      await records.notice(agentId, changes.join(' '));
      state.restartAfterTurn = true;
    }
    if (state.restartAfterTurn && state.phase === 'idle' && !state.unprompted) {
      state.restartAfterTurn = false;
      this.#closeLive(agentId, state);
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
    const state = this.#states.get(agentId);
    if (state?.unprompted) return 'running';
    const phase = state?.phase ?? 'idle';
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
      if (state.phase === 'running' || state.unprompted) {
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
    for (const [agentId, state] of this.#states) this.#closeLive(agentId, state);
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
        if (state.pending[0]?.handoff && !slot.immediate) {
          // A handoff never waits for a slot: it would hold up the user's turns.
          slot.cancel();
          // Granted just before the cancel: give it back.
          if (await slot.granted) slots.release();
          state.cancelWait = null;
          state.pending = [];
          state.phase = 'idle';
          this.#afterIdle(agentId, state);
          continue;
        }
        if (!slot.immediate) await records.setStatus(agentId, 'queued');
        const granted = await slot.granted;
        state.cancelWait = null;
        if (!granted || state.pending.length === 0) {
          if (granted) slots.release();
          state.phase = 'idle';
          await records.setStatus(agentId, this.#statusAfterLoop(state));
          if (!state.unprompted) this.#afterIdle(agentId, state);
          continue;
        }
        state.phase = 'running';
        state.unprompted = false;
        if (state.restartAfterTurn) {
          state.restartAfterTurn = false;
          this.#closeLive(agentId, state);
        }
        let handoff = state.pending[0]?.handoff;
        if (handoff && !(await this.#openForHandoff(agentId, state))) {
          slots.release();
          state.pending = state.pending.filter((m) => !m.handoff);
          state.phase = 'idle';
          if (state.pending.length === 0) this.#afterIdle(agentId, state);
          continue;
        }
        // A message that came while the session opened replaced the handoff.
        handoff = state.pending[0]?.handoff;
        let outcome: TurnOutcome;
        try {
          // A message arriving from here on waits for the next turn.
          const handoffMessages = handoff ? state.pending.splice(0) : [];
          if (handoff) {
            await records.appendEntry(agentId, {
              id: handoff.entryId,
              kind: 'user_message',
              // A handoff request is plain text, never with images.
              text: handoffMessages
                .map((m) => (typeof m.prompt === 'string' ? m.prompt : ''))
                .join('\n\n'),
              source: 'user',
              attachments: [],
              pickup: null,
              handoff: true,
            });
            await records.updateRuntime(agentId, (agent, now) => ({
              status: 'running',
              handoff: { turnStartedAt: now, afterActivityAt: agent.lastActivityAt },
            }));
          } else {
            await records.setStatus(agentId, 'running');
          }
          const live = await this.#ensureLive(agentId, state);
          const done = new Promise<TurnOutcome>((resolve) => {
            state.finishTurn = resolve;
          });
          const messages = handoff ? handoffMessages : state.pending.splice(0);
          live.session.send(joinPrompts(messages.map((m) => m.prompt)));
          const titleText = messages.map((m) => m.titleText).join('\n\n');
          void this.#titleIfUntitled(agentId, state, live.session, titleText);
          outcome = await done;
        } catch (err) {
          state.pending = [];
          outcome = { error: toError(err), result: null };
        } finally {
          slots.release();
          state.phase = 'idle';
        }
        await this.#afterTurn(agentId, state, outcome, handoff !== undefined).catch(
          (err: unknown) => {
            logger.error({ err, agentId }, 'recording the end of a turn failed');
          },
        );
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
    // Nothing to title from (a pickup without text): a later message titles the agent.
    if (state.titling || text.trim() === '') return;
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

  /**
   * Resumes the session for a handoff turn before anything is written: a chat whose session
   * cannot be resumed gets no handoff and no notice. Returns whether the session is open.
   */
  async #openForHandoff(agentId: AgentId, state: AgentState): Promise<boolean> {
    try {
      await this.#ensureLive(agentId, state, true);
      return true;
    } catch (err) {
      this.#d.logger.info({ err, agentId }, 'skipping the handoff: the session did not resume');
      return false;
    }
  }

  /**
   * A failed or interrupted handoff turn leaves the agent idle, its notice is enough, and keeps
   * `lastActivityAt`: the prompt cache may not have been refreshed, and the chat offers no
   * handoff.
   */
  async #afterTurn(
    agentId: AgentId,
    state: AgentState,
    outcome: TurnOutcome,
    handoff: boolean,
  ): Promise<void> {
    const { records, logger, clock } = this.#d;
    let context: AgentContext | null = null;
    if (outcome.error) {
      logger.warn({ err: outcome.error, agentId }, 'turn failed');
      this.#closeLive(agentId, state);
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
    const status = failed && !handoff ? 'error' : this.#statusAfterLoop(state);
    const handedOff = !failed && result !== null && !result.isError && !state.interrupted;
    await records.updateRuntime(agentId, (agent) => ({
      status,
      lastActivityAt: handoff && !handedOff ? agent.lastActivityAt : clock.now(),
      ...(context !== null && { context }),
      ...(result !== null && { usage: addUsage(agent.usage, result) }),
    }));
    if (!state.unprompted) this.#afterIdle(agentId, state);
  }

  /**
   * The loop left a turn or a wait. A session still working goes on with a turn of its own (its
   * result came before it was done, or a background task finished); otherwise the agent is idle.
   */
  #statusAfterLoop(state: AgentState): 'running' | 'idle' {
    state.unprompted = state.busy && state.live !== null;
    return state.unprompted ? 'running' : 'idle';
  }

  /** A turn the session started by itself began: it holds the status until the session is idle. */
  #beginUnprompted(agentId: AgentId, state: AgentState): void {
    if (state.unprompted) return;
    state.unprompted = true;
    this.#clearIdle(state);
    this.#d.records.setStatus(agentId, 'running').catch((err: unknown) => {
      this.#d.logger.error({ err, agentId }, 'recording a turn of the session failed');
    });
  }

  #endUnprompted(agentId: AgentId, state: AgentState): void {
    if (!state.unprompted) return;
    state.unprompted = false;
    this.#d.records.setStatus(agentId, 'idle').catch((err: unknown) => {
      this.#d.logger.error({ err, agentId }, 'recording the end of a turn failed');
    });
    this.#afterIdle(agentId, state);
  }

  /** Records the result of a turn the session started by itself; the turn ends when it is idle. */
  async #unpromptedResult(agentId: AgentId, result: TurnResultContent): Promise<void> {
    const { records, clock } = this.#d;
    await records.updateRuntime(agentId, (agent) => ({
      lastActivityAt: clock.now(),
      usage: addUsage(agent.usage, result),
    }));
  }

  /** Nothing runs any more: apply a pending restart, then let an unused session close. */
  #afterIdle(agentId: AgentId, state: AgentState): void {
    if (state.restartAfterTurn) {
      state.restartAfterTurn = false;
      this.#closeLive(agentId, state);
    }
    this.#armIdle(agentId, state);
  }

  /** `forHandoff`: fail instead of starting a new conversation when the old one is gone. */
  async #ensureLive(agentId: AgentId, state: AgentState, forHandoff = false): Promise<Live> {
    if (state.live) return state.live;
    const { records, repos, accounts, runtime, broker, defaultConfigDir } = this.#d;
    const agent = await records.get(agentId);
    const workspace = await repos.workspaces.findById(agent.workspaceId);
    if (!workspace) throw new NotFoundError('workspace', agent.workspaceId);
    const configDir = agent.account === null ? null : await accounts.configDir(agent.account);
    let resume = agent.claudeSessionId;
    if (resume !== null) {
      const found = await ensureTranscript(
        resume,
        workspace.path,
        configDir ?? defaultConfigDir,
        await this.#configDirs(),
      );
      if (!found) {
        if (forHandoff) throw new Error('The earlier conversation was not found');
        await records.notice(agentId, 'The earlier conversation was not found; starting anew.');
        resume = null;
      }
    }
    state.known = { model: agent.model, effort: agent.effort, account: agent.account };
    const marker: SessionMarker = { sessionId: resume };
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
        canUseTool: (ask) => broker.request(agentId, ask),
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
    // The session also works on its own (a finished background task is answered unprompted).
    // The idle timer counts from when it last did anything, not from the last turn sent.
    if (state.live?.marker === marker && state.phase === 'idle') {
      if (output.type === 'entry' || output.type === 'delta') this.#clearIdle(state);
      else if (output.type === 'turn_end') this.#armIdle(agentId, state);
    }
    switch (output.type) {
      case 'session':
        if (marker.sessionId === output.sessionId) return;
        marker.sessionId = output.sessionId;
        records.updateRuntime(agentId, () => ({ claudeSessionId: output.sessionId })).catch(fail);
        return;
      case 'entry':
        records.appendEntry(agentId, output.entry).catch(fail);
        return;
      case 'delta':
        records.delta(agentId, output.entryId, output.kind, output.text);
        return;
      case 'turn_end': {
        // Without a turn of the loop waiting, the session ran this one by itself.
        const sent = state.finishTurn !== null;
        void records
          .appendEntry(agentId, output.entry)
          .catch(fail)
          .finally(() => {
            if (sent) this.#finish(state, { error: null, result: output.entry });
            else this.#unpromptedResult(agentId, output.entry).catch(fail);
          });
        return;
      }
      case 'busy':
        if (state.live?.marker !== marker) return;
        state.busy = output.busy;
        // During the loop's turns and waits the loop owns the status.
        if (state.phase !== 'idle') return;
        if (output.busy) this.#beginUnprompted(agentId, state);
        else this.#endUnprompted(agentId, state);
        return;
      case 'task':
        if (state.live?.marker !== marker) return;
        if (output.running) {
          state.tasks.add(output.taskId);
        } else if (state.tasks.delete(output.taskId) && state.tasks.size === 0) {
          if (state.phase === 'idle' && !state.unprompted) this.#armIdle(agentId, state);
        }
        return;
    }
  }

  #onEnd(agentId: AgentId, state: AgentState, marker: SessionMarker, error: Error | null): void {
    if (state.live?.marker === marker) {
      state.live = null;
      state.tasks.clear();
      state.busy = false;
      this.#clearIdle(state);
      if (state.unprompted) {
        const reason = error ? `: ${error.message}` : '.';
        this.#d.records.notice(agentId, `The session ended${reason}`).catch(() => undefined);
        this.#endUnprompted(agentId, state);
      }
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
      if (state.live === live && (state.phase === 'running' || state.unprompted)) {
        this.#closeLive(agentId, state);
      }
    }, INTERRUPT_GRACE_MS);
    timer.unref();
    await live.session.interrupt().catch((err: unknown) => {
      this.#d.logger.warn({ err, agentId }, 'interrupt failed; closing the session');
      this.#closeLive(agentId, state);
    });
  }

  #closeLive(agentId: AgentId, state: AgentState): void {
    this.#clearIdle(state);
    const live = state.live;
    if (!live) return;
    state.live = null;
    state.tasks.clear();
    state.busy = false;
    live.session.close();
    this.#endUnprompted(agentId, state);
  }

  #armIdle(agentId: AgentId, state: AgentState): void {
    this.#clearIdle(state);
    if (!state.live) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = null;
      // Closing the session would kill its work: its own turn and background tasks re-arm this.
      if (state.phase !== 'idle' || state.unprompted || state.tasks.size > 0) return;
      this.#d.logger.debug({ agentId }, 'closing idle session');
      this.#closeLive(agentId, state);
    }, this.#d.idleTimeoutMs);
    state.idleTimer.unref();
  }

  #clearIdle(state: AgentState): void {
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}
