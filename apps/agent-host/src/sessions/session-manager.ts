import { NotFoundError } from '@modelboard/core';
import type { AccountDirectory, Clock, Repositories } from '@modelboard/core';
import type {
  AccountName,
  AgentContext,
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
  RuntimeOutput,
  RuntimeSession,
  TurnResultContent,
} from '../runtime/agent-runtime.ts';
import type { AgentRecords } from './agent-records.ts';
import type { PermissionBroker } from './permission-broker.ts';
import { ensureTranscript } from './transcripts.ts';
import type { TurnSlots } from './turn-slots.ts';

/** How long an interrupted turn may take to wind down before its session is closed. */
const INTERRUPT_GRACE_MS = 10_000;
const SHUTDOWN_GRACE_MS = 10_000;

export interface SessionManagerDeps {
  runtime: AgentRuntime;
  records: AgentRecords;
  broker: PermissionBroker;
  repos: Repositories;
  accounts: AccountDirectory;
  slots: TurnSlots;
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

/** What the host knows about one agent while it runs. */
class AgentState {
  pending: string[] = [];
  phase: 'idle' | 'waiting' | 'running' = 'idle';
  looping: Promise<void> | null = null;
  live: Live | null = null;
  /** Config the agent last ran with, to tell what a reload changed. */
  known: RunConfig | null = null;
  cancelWait: (() => void) | null = null;
  finishTurn: ((outcome: TurnOutcome) => void) | null = null;
  interrupted = false;
  restartAfterTurn = false;
  idleTimer: NodeJS.Timeout | null = null;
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

  /** Agents a previous host left mid-turn go back to idle, with a notice. */
  async recover(): Promise<number> {
    const { repos, records } = this.#d;
    const stuck = await repos.agents.listByStatus(['running', 'queued', 'awaiting_permission']);
    for (const agent of stuck) {
      for (const entry of await repos.entries.listPendingPermissions(agent.id)) {
        if (entry.kind !== 'permission_request') continue;
        await records.appendEntry(agent.id, {
          id: entry.id,
          kind: entry.kind,
          requestId: entry.requestId,
          toolName: entry.toolName,
          input: entry.input,
          title: entry.title,
          reason: entry.reason,
          decision: 'denied',
        });
      }
      await records.setStatus(agent.id, 'idle');
      await records.notice(agent.id, 'Interrupted: agent host restarted.');
    }
    return stuck.length;
  }

  async sendMessage(agentId: AgentId, input: InternalMessageInput): Promise<void> {
    const { records, repos } = this.#d;
    const entryId = input.messageId as string as EntryId;
    const agent = await records.get(agentId);
    if (this.#seenMessages.has(entryId) || (await repos.entries.findById(entryId))) return;
    this.#seenMessages.add(entryId);
    const state = this.#state(agentId, agent);
    await records.appendEntry(agentId, {
      id: entryId,
      kind: 'user_message',
      text: input.text,
      source: input.source,
    });
    if (this.#closing) return;
    state.pending.push(input.text);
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
      await this.#d.records.notice(agentId, `Stopped before it started.${unsent}`);
    } else if (state.phase === 'running') {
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
    const wasActive = state.phase !== 'idle';
    state.cancelWait?.();
    if (state.phase === 'running') {
      state.interrupted = true;
      this.#d.broker.denyAll(agentId, 'The agent was stopped.');
    }
    this.#closeLive(state);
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

  /** Interrupts running turns, drops queued ones and closes every session. */
  async shutdown(): Promise<void> {
    this.#closing = true;
    const { records, logger } = this.#d;
    for (const [agentId, state] of this.#states) {
      state.pending = [];
      state.cancelWait?.();
      if (state.phase === 'running') {
        await records.notice(agentId, 'Interrupted: agent host stopped.').catch((err: unknown) => {
          logger.error({ err, agentId }, 'writing the stop notice failed');
        });
        void this.#interruptTurn(agentId, state, 'The agent host is stopping.');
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

  async #loop(agentId: AgentId, state: AgentState): Promise<void> {
    const { records, slots, logger } = this.#d;
    try {
      while (state.pending.length > 0 && !this.#closing) {
        state.phase = 'waiting';
        state.interrupted = false;
        this.#clearIdle(state);
        const slot = slots.acquire();
        state.cancelWait = slot.cancel;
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
          live.session.send(state.pending.splice(0).join('\n\n'));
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
  }

  async #ensureLive(agentId: AgentId, state: AgentState): Promise<Live> {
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
      case 'turn_end':
        void records
          .appendEntry(agentId, output.entry)
          .catch(fail)
          .finally(() => {
            this.#finish(state, { error: null, result: output.entry });
          });
        return;
    }
  }

  #onEnd(agentId: AgentId, state: AgentState, marker: SessionMarker, error: Error | null): void {
    if (state.live?.marker === marker) {
      state.live = null;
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
    live.session.close();
  }

  #armIdle(agentId: AgentId, state: AgentState): void {
    this.#clearIdle(state);
    if (!state.live) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = null;
      if (state.phase !== 'idle') return;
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
