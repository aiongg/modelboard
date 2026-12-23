import { continuationOf, HandoffGuardState } from '@modelboard/core';
import type { AgentUseCases, Clock, Repositories } from '@modelboard/core';
import {
  HANDOFF_REMINDER_STEP,
  handoffLimits,
  isHandoffTurn,
  newAgentId,
  newMessageId,
  overHandoffLimit,
  waitsOnOwner,
} from '@modelboard/shared';
import type { Agent, AgentId, InternalMessageInput, Task, Timestamp } from '@modelboard/shared';
import type { Logger } from 'pino';
import { LinkError } from '../link/http.ts';
import { handoffReminder, handOffNow, limitHandoffRequest } from './handoff-texts.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const TICK_MS = 5 * SECOND;
const PROMPT_WAIT_MS = 30 * MINUTE;
/** An interrupted turn still going after this is interrupted again. */
const INTERRUPT_AGAIN_MS = MINUTE;
/** How long a chat that ended its turn is watched for a size that arrives late. */
const LATE_SIZE_MS = MINUTE;
const NOT_STARTED_MS = 3 * MINUTE;
/** The same while the chat's computer cannot be reached, whose news come later. */
const NOT_STARTED_OFFLINE_MS = 30 * MINUTE;
const SUCCESSOR_MS = 2 * MINUTE;
/** The last of a turn's news from another process may come after its status. */
const TURN_SETTLES_MS = 10 * SECOND;
/** Of a task's journal, the latest lines looked through for a handoff. */
const JOURNAL_LINES = 50;
/** A turn this young may still show the size of the conversation the chat left behind. */
const SIZE_SETTLES_MS = 15 * SECOND;
/** A chat whose look failed is looked at again after a tick, then ever later, up to this. */
const RETRY_MAX_MS = 10 * MINUTE;
/** Handoff turns after which only a message brings another. */
const MAX_FAILURES = 2;

const IN_TURN: readonly Agent['status'][] = ['running', 'queued', 'awaiting_permission'];

/** Releases (their commits) whose workers remind their agent themselves. */
const SELF_REMINDING = /(?:d0f59385|32d6fe3e)/;

const INITIAL = HandoffGuardState.parse({ phase: 'watching' });

export interface HandoffGuardDeps {
  repos: Repositories;
  clock: Clock;
  agents: Pick<AgentUseCases, 'pickUp' | 'takePickup' | 'restorePickup' | 'reopenChat'>;
  supervisor: {
    /** Sends a message past this guard. `notify`: a failed start leaves a notice in the chat. */
    deliver: (agentId: AgentId, input: InternalMessageInput, notify: boolean) => Promise<void>;
    /** Stops the turn; not the owner's Stop, which comes with `ownerStopped`. */
    interruptTurn: (agentId: AgentId) => Promise<void>;
    /** The release of the agent's connected worker; null when it has none. */
    workerRelease: (agentId: AgentId) => string | null;
  };
  /** Leaves a notice in the chat. */
  notice: (agentId: AgentId, text: string) => Promise<unknown>;
  /** The chat's handoffs failed and no message waits: its task stands still until the owner acts. */
  onGaveUp: (agentId: AgentId, reason: string) => Promise<void>;
  logger: Logger;
  /** Tests shorten these. */
  tickMs?: number;
  promptWaitMs?: number;
  sizeSettlesMs?: number;
}

/** One look at a chat: what is stored about it, as read together. */
interface View {
  agent: Agent;
  task: Task | null;
  state: HandoffGuardState;
  held: InternalMessageInput[];
  now: number;
}

/**
 * Keeps every agent's context from filling up, on every computer and worker release: agents at
 * work are reminded to hand off, and at `handoffLimits` the next turn is the handoff turn. It
 * runs in the hub's host, from what the database holds: context sizes come from
 * `ContextSampler`, its own state is in `handoff_guards`, so a restart goes on where it stopped.
 *
 * Every tick it looks at the agents in a turn and at the chats with something to follow up; an
 * idle chat over the limit is left alone until its next message. Such messages are held (`hold`)
 * and go, in order, to the chat that continues it: the task's next session, or for a chat
 * without a task a new chat picked up from it.
 *
 * A prompt that waits on the owner delays the handoff by up to 30 minutes, unless the owner
 * writes to the chat meanwhile or its context goes on growing. It is then withdrawn, and its text
 * goes into the handoff request, for the next session to ask again.
 */
export class HandoffGuard {
  readonly #d: HandoffGuardDeps;
  /** One agent's looks run one after another. */
  readonly #queues = new Map<AgentId, Promise<void>>();
  /** Chats whose last looks failed: how many in a row, and when the next is due. */
  readonly #failed = new Map<AgentId, { times: number; retryAt: number }>();
  #timer: NodeJS.Timeout | null = null;
  #tick: Promise<void> | null = null;
  #closed = false;

  constructor(deps: HandoffGuardDeps) {
    this.#d = deps;
  }

  start(): void {
    this.#timer = setInterval(() => void this.tick(), this.#d.tickMs ?? TICK_MS);
    this.#timer.unref();
  }

  async close(): Promise<void> {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#tick;
    await Promise.all(this.#queues.values());
  }

  /** Whether the session's handoff is one this guard asked for (`LIMIT_HANDOFF_NOTE`). */
  async requested(agentId: AgentId): Promise<boolean> {
    return (await this.#d.repos.handoffGuards.find(agentId))?.state.phase === 'requested';
  }

  /**
   * The owner stopped the agent's turn: no handoff follows it, which would go on with the work.
   * The next message brings the handoff.
   */
  ownerStopped(agentId: AgentId): void {
    void this.#enqueue(agentId, async () => {
      const { repos } = this.#d;
      const agent = await repos.agents.findById(agentId);
      if (!agent || agent.turnStartedAt === null || !this.#isLarge(agent, null)) return;
      const state = structuredClone((await repos.handoffGuards.find(agentId))?.state ?? INITIAL);
      state.stoppedTurn = agent.turnStartedAt;
      await repos.handoffGuards.save({ agentId, settled: false, state });
    });
  }

  /**
   * Takes a message for an agent that may take no further turn. False: the message goes to the
   * agent as usual. A handoff request does, and so does a new chat's first message.
   */
  async hold(agentId: AgentId, input: InternalMessageInput): Promise<boolean> {
    if (input.handoff === true || input.pickup !== undefined) return false;
    const { repos, clock } = this.#d;
    const agent = await repos.agents.findById(agentId);
    if (!agent) return false;
    if (!overHandoffLimit(agent) && (await repos.handoffGuards.listHeld(agentId)).length === 0) {
      return false;
    }
    // Sent again after the agent took it.
    if (await repos.marks.findById(input.messageId as string as never)) return true;
    // Its model and effort are in the agent row, which the next chat copies.
    const { config, midTurn, ...message } = input;
    void config;
    void midTurn;
    await repos.handoffGuards.hold({ agentId, input: message }, clock.now());
    void this.#look(agentId);
    return true;
  }

  tick(): Promise<void> {
    this.#tick ??= this.#lookAtAll()
      .catch((err: unknown) => {
        this.#d.logger.error({ err }, 'looking for large contexts failed');
      })
      .finally(() => {
        this.#tick = null;
      });
    return this.#tick;
  }

  async #lookAtAll(): Promise<void> {
    const { repos } = this.#d;
    const [working, unsettled, settings] = await Promise.all([
      repos.agents.listByStatus(IN_TURN),
      repos.handoffGuards.listUnsettled(),
      repos.settings.get(),
    ]);
    const ids = new Set(unsettled);
    for (const agent of working) {
      if (this.#isLarge(agent, settings.remindBusyAboveTokens)) ids.add(agent.id);
    }
    // Not awaited: one chat whose worker takes long to start holds up no other.
    const now = Date.now();
    for (const id of ids) {
      if (!this.#queues.has(id) && (this.#failed.get(id)?.retryAt ?? 0) <= now) void this.#look(id);
    }
  }

  /** Large enough to follow: a turn that ends while no host runs must be known to have run. */
  #isLarge(agent: Agent, remindAbove: number | null): boolean {
    if (agent.context === null || agent.freshStart !== null) return false;
    const half = handoffLimits(agent.context.maxTokens).limit / 2;
    return agent.context.usedTokens >= Math.min(half, remindAbove ?? half);
  }

  #look(agentId: AgentId): Promise<void> {
    return this.#enqueue(agentId, async () => {
      if (this.#closed) return;
      await this.#evaluate(agentId);
      this.#failed.delete(agentId);
    });
  }

  #enqueue(agentId: AgentId, work: () => Promise<void>): Promise<void> {
    const run = (this.#queues.get(agentId) ?? Promise.resolve())
      .then(work)
      .catch((err: unknown) => {
        // Kept as it was: a later tick tries again.
        const times = (this.#failed.get(agentId)?.times ?? 0) + 1;
        const wait = Math.min((this.#d.tickMs ?? TICK_MS) * 2 ** times, RETRY_MAX_MS);
        this.#failed.set(agentId, { times, retryAt: Date.now() + wait });
        this.#d.logger.warn({ err, agentId, times }, 'following up a large context failed');
      });
    this.#queues.set(agentId, run);
    void run.then(() => {
      if (this.#queues.get(agentId) === run) this.#queues.delete(agentId);
    });
    return run;
  }

  async #evaluate(agentId: AgentId): Promise<void> {
    const { repos, clock } = this.#d;
    const [agent, row, held] = await Promise.all([
      repos.agents.findById(agentId),
      repos.handoffGuards.find(agentId),
      repos.handoffGuards.listHeld(agentId),
    ]);
    if (!agent) return;
    const task = agent.taskId ? ((await repos.tasks.findById(agent.taskId)) ?? null) : null;
    let state = structuredClone(row?.state ?? INITIAL);
    const over = overHandoffLimit(agent);
    if (!over && held.length === 0 && (state.successor !== null || state.phase === 'written')) {
      // Rewound or cleared: the chat goes on by itself.
      state = structuredClone(INITIAL);
    }
    const view: View = { agent, task, state, held, now: Date.parse(clock.now()) };

    if (state.successor !== null || state.phase === 'written') {
      await this.#afterHandoff(view);
      return;
    }
    if (agent.closedAt !== null) {
      await this.#afterClose(view);
      return;
    }
    const inTurn = IN_TURN.includes(agent.status);
    if (state.outgoing !== null) {
      await this.#sendAndClear(view);
      return;
    }
    if (state.phase === 'returning') {
      await this.#returnHeld(view);
    } else if (state.phase === 'requested') {
      await this.#duringHandoff(view, inTurn);
    } else if (inTurn) {
      await this.#inTurn(view);
    } else {
      await this.#afterTurn(view);
    }
  }

  // In a turn

  async #inTurn(view: View): Promise<void> {
    const { agent, task, state, held, now } = view;
    const settings = await this.#d.repos.settings.get();
    if (!this.#isLarge(agent, settings.remindBusyAboveTokens) || agent.context === null) {
      // Held while the row still had the size of a conversation it left behind.
      if (held.length > 0) await this.#returnHeld(view);
      else await this.#d.repos.handoffGuards.remove(agent.id);
      return;
    }
    // Handing off or done already.
    const leaving =
      isHandoffTurn(agent) ||
      (task !== null && task.lifecycle !== 'open') ||
      (await this.#handoffCall(agent, agent.turnStartedAt)) !== null;
    if (leaving || agent.status === 'queued') {
      await this.#save(view, false);
      return;
    }
    if (state.phase === 'interrupting') {
      if (agent.turnStartedAt !== state.interruptedTurn) {
        // What waited in the worker's queue runs now; the handoff turn comes after it.
        await this.#request(view);
      } else if (since(state.interruptedAt, now) > INTERRUPT_AGAIN_MS) {
        await this.#interrupt(view);
      }
      return;
    }
    if (since(agent.turnStartedAt, now) < (this.#d.sizeSettlesMs ?? SIZE_SETTLES_MS)) {
      await this.#save(view, false);
      return;
    }
    const { usedTokens } = agent.context;
    const { limit, interrupt } = handoffLimits(agent.context.maxTokens);
    if (usedTokens < limit) {
      state.promptSince = null;
      this.#remind(view, usedTokens, settings.remindBusyAboveTokens);
    } else if (this.#promptHolds(view, usedTokens)) {
      // The turn waits on the owner.
    } else if (usedTokens >= interrupt || state.promptSince !== null) {
      state.prompts = await this.#openPrompts(agent);
      await this.#interrupt(view);
      return;
    } else if (state.toldTurn !== agent.turnStartedAt) {
      state.toldTurn = agent.turnStartedAt;
      state.outgoing = {
        messageId: newMessageId(),
        kind: 'note',
        text: handOffNow(usedTokens, interrupt, agent.taskId !== null),
      };
      this.#d.logger.info({ agentId: agent.id, usedTokens }, 'told an agent to hand off now');
    }
    await this.#save(view, false);
    if (state.outgoing !== null) await this.#sendAndClear(view);
  }

  #remind(view: View, used: number, threshold: number | null): void {
    const { agent, state } = view;
    if (threshold === null || used < threshold) {
      state.remindedAt = null;
      return;
    }
    if (SELF_REMINDING.test(this.#d.supervisor.workerRelease(agent.id) ?? '')) return;
    const mark = used - ((used - threshold) % HANDOFF_REMINDER_STEP);
    const last = state.remindedAt;
    if (last !== null && used >= last && mark < last + HANDOFF_REMINDER_STEP) return;
    state.remindedAt = mark;
    // A context that shrank a little is not worth another reminder.
    if (last !== null && used < last) return;
    state.outgoing = {
      messageId: newMessageId(),
      kind: 'note',
      text: handoffReminder(used, agent.taskId !== null),
    };
    this.#d.logger.info({ agentId: agent.id, usedTokens: used }, 'reminded an agent to hand off');
  }

  /**
   * A prompt waits on the owner and the handoff waits for it. Sets `promptSince` while there is
   * a prompt, so a false answer with it set means the prompt has had its time.
   */
  #promptHolds({ agent, state, held, now }: View, usedTokens: number): boolean {
    if (!waitsOnOwner(agent)) {
      state.promptSince = null;
      return false;
    }
    if (state.promptSince === null) {
      state.promptSince = new Date(now).toISOString() as Timestamp;
      state.promptTokens = usedTokens;
    }
    const limits = handoffLimits(agent.context?.maxTokens ?? 0);
    const grows = usedTokens >= limits.interrupt && usedTokens > state.promptTokens;
    const wrote = held.some((m) => m.source === 'user');
    return (
      !grows && !wrote && since(state.promptSince, now) < (this.#d.promptWaitMs ?? PROMPT_WAIT_MS)
    );
  }

  async #openPrompts(agent: Agent): Promise<string[]> {
    if (!waitsOnOwner(agent)) return [];
    const marks = await this.#d.repos.marks.listByAgent(agent.id);
    return marks
      .filter((m) => m.kind === 'permission_request' && m.data['decision'] === 'pending')
      .map(({ data }) => {
        const input = JSON.stringify(data['input'] ?? null).slice(0, 4_000);
        return `- ${String(data['title'] ?? data['toolName'])}: ${input}`;
      });
  }

  async #interrupt(view: View): Promise<void> {
    const { agent, state, now } = view;
    state.phase = 'interrupting';
    state.interruptedTurn = agent.turnStartedAt;
    state.interruptedAt = new Date(now).toISOString() as Timestamp;
    await this.#save(view, false);
    this.#d.logger.info(
      { agentId: agent.id, context: agent.context, prompts: state.prompts.length },
      'interrupting a turn for its handoff',
    );
    await this.#d.supervisor.interruptTurn(agent.id);
  }

  /** When the session called the `handoff` tool since `from`; null when it did not. */
  async #handoffCall(agent: Agent, from: Timestamp | null): Promise<Timestamp | null> {
    if (agent.taskId === null || from === null) return null;
    const journal = await this.#d.repos.taskEvents.listByTask(agent.taskId, JOURNAL_LINES);
    const call = journal.findLast(
      (e) => e.type === 'session_ended' && e.actor === agent.id && e.at >= from,
    );
    return call?.at ?? null;
  }

  // After a turn

  async #afterTurn(view: View): Promise<void> {
    const { agent, task, state, held, now } = view;
    if (!overHandoffLimit(agent)) {
      state.phase = 'watching';
      if (held.length > 0) await this.#returnHeld(view);
      else if (since(agent.updatedAt, now) < LATE_SIZE_MS) await this.#save(view, false);
      else if (state.remindedAt === null) await this.#d.repos.handoffGuards.remove(agent.id);
      else await this.#save(view, true);
      return;
    }
    if (isHandoffTurn(agent) && agent.handoff?.turnStartedAt !== state.handoffBefore) {
      // The owner's or the idle sweep's own handoff turn.
      state.phase = 'requested';
      state.handoffBefore = null;
      state.requestedAt = agent.turnStartedAt;
      await this.#duringHandoff(view, false);
      return;
    }
    const called = await this.#handoffCall(agent, agent.turnStartedAt);
    if (task?.lifecycle === 'open' && called !== null && state.failures === 0) {
      if (sinceCall(agent, called, now) < SUCCESSOR_MS) await this.#save(view, false);
      else await this.#handoffFailed(view, 'no session continued the task');
      return;
    }
    if (task !== null && task.lifecycle !== 'open') {
      // A closed task takes no handoff: a message goes on in a chat picked up from this one.
      if (held.length > 0) await this.#moveOn(view);
      else await this.#save(view, true);
      return;
    }
    const stopped = state.stoppedTurn !== null && state.stoppedTurn === agent.turnStartedAt;
    if (
      held.length === 0 &&
      (agent.status === 'error' || stopped || state.failures >= MAX_FAILURES)
    ) {
      state.phase = 'watching';
      await this.#save(view, true);
      return;
    }
    if (this.#promptHolds(view, agent.context?.usedTokens ?? 0)) {
      await this.#save(view, false);
      return;
    }
    if (state.phase !== 'interrupting') state.prompts = await this.#openPrompts(agent);
    await this.#request(view);
  }

  async #request(view: View): Promise<void> {
    const { agent, state } = view;
    const { repos, clock, logger } = this.#d;
    state.phase = 'requested';
    state.handoffBefore = agent.handoff?.turnStartedAt ?? null;
    state.requestedAt = clock.now();
    state.promptSince = null;
    state.outgoing = {
      messageId: newMessageId(),
      kind: 'request',
      text: limitHandoffRequest(await repos.settings.get(), agent, state.prompts),
    };
    await this.#save(view, false);
    logger.info(
      { agentId: agent.id, context: agent.context, backgroundJobs: agent.backgroundJobs },
      'requesting the handoff of a chat at its context limit',
    );
    await this.#sendAndClear(view);
  }

  async #duringHandoff(view: View, inTurn: boolean): Promise<void> {
    const { agent, task, state, now } = view;
    const ran = agent.handoff !== null && agent.handoff.turnStartedAt !== state.handoffBefore;
    if (inTurn) {
      const stuck = isHandoffTurn(agent) && agent.status === 'awaiting_permission';
      if (stuck) state.promptSince ??= new Date(now).toISOString() as Timestamp;
      else state.promptSince = null;
      if (stuck && since(state.promptSince, now) >= (this.#d.promptWaitMs ?? PROMPT_WAIT_MS)) {
        await this.#d.supervisor.interruptTurn(agent.id);
      }
      await this.#save(view, false);
      return;
    }
    if (task !== null && task.lifecycle !== 'open') {
      // It closed its task instead.
      state.phase = 'watching';
      await this.#afterTurn(view);
      return;
    }
    if (!ran || agent.handoff === null) {
      const offline = this.#d.supervisor.workerRelease(agent.id) === null;
      const last = Math.min(since(state.requestedAt, now), since(agent.updatedAt, now));
      if (last < (offline ? NOT_STARTED_OFFLINE_MS : NOT_STARTED_MS)) await this.#save(view, false);
      else await this.#handoffFailed(view, 'the handoff turn did not start');
      return;
    }
    const turn = agent.handoff.turnStartedAt;
    const called = await this.#handoffCall(agent, turn);
    const ended = agent.lastActivityAt !== null && agent.lastActivityAt >= turn;
    if (!ended && isHandoffTurn(agent)) {
      await this.#handoffFailed(view, 'the handoff turn failed or was stopped');
    } else if (task === null) {
      state.phase = 'written';
      if (view.held.length > 0) await this.#moveOn(view);
      else await this.#save(view, true);
    } else if (called !== null) {
      if (sinceCall(agent, called, now) < SUCCESSOR_MS) await this.#save(view, false);
      else await this.#handoffFailed(view, 'no session continued the task');
    } else if (since(agent.updatedAt, now) < TURN_SETTLES_MS) {
      await this.#save(view, false);
    } else {
      await this.#handoffFailed(view, 'the handoff turn did not call the handoff tool');
    }
  }

  /**
   * The one place where it is known that a chat at its limit has no handoff. Held messages go on
   * in a chat picked up from this one. Without any, the handoff is asked for once more, unless
   * the owner stopped it.
   */
  async #handoffFailed(view: View, reason: string): Promise<void> {
    const { agent, state } = view;
    this.#d.logger.warn({ agentId: agent.id, reason }, 'the handoff at the context limit failed');
    state.failures += 1;
    state.handoffBefore = agent.handoff?.turnStartedAt ?? null;
    state.phase = 'watching';
    if (view.held.length > 0) {
      await this.#moveOn(view);
      return;
    }
    const gaveUp = state.failures >= MAX_FAILURES;
    await this.#save(view, gaveUp);
    if (gaveUp) await this.#d.onGaveUp(agent.id, reason);
  }

  // Held messages

  /** Gives the held messages to the chat itself, whose context is small after all. */
  async #returnHeld(view: View): Promise<void> {
    const { agent, state } = view;
    state.phase = 'returning';
    await this.#save(view, false);
    await this.#deliverHeld(agent.id, (input) => this.#deliver(agent.id, agent.id, input));
    state.phase = 'watching';
    state.prompts = [];
    await this.#save(view, true);
  }

  /** The chat closed: the held messages go to the one its task went on in. */
  async #afterClose(view: View): Promise<void> {
    const { agent, held, now } = view;
    const { repos } = this.#d;
    if (held.length === 0) {
      await repos.handoffGuards.remove(agent.id);
      return;
    }
    const sessions = agent.taskId === null ? [] : await repos.agents.listByTasks([agent.taskId]);
    let next = continuationOf(sessions, agent.id);
    if (next && next.closedAt === null && next.turnStartedAt === null && next.status === 'idle') {
      // Its task packet comes first.
      if (since(next.createdAt, now) < SUCCESSOR_MS) return;
      // It never started: the owner may have started another.
      next = sessions.findLast((s) => s.closedAt === null && s.turnStartedAt !== null);
    }
    if (!next || next.id === agent.id || next.closedAt !== null) {
      await this.#moveOn(view);
      return;
    }
    const to = next.id;
    if (overHandoffLimit(next)) {
      await repos.handoffGuards.moveHeld(agent.id, next.id);
      void this.#look(next.id);
      return;
    }
    await this.#deliverHeld(agent.id, (input) => this.#deliver(agent.id, to, input));
    await repos.handoffGuards.remove(agent.id);
  }

  /**
   * The chat goes on in another. Turns its background jobs still start are cut off once it would
   * fill up.
   */
  async #afterHandoff(view: View): Promise<void> {
    const { agent, state, held, now } = view;
    if (held.length > 0) {
      await this.#moveOn(view);
      return;
    }
    await this.#save(view, true);
    if (agent.status !== 'running' || agent.context === null) return;
    if (agent.context.usedTokens < handoffLimits(agent.context.maxTokens).interrupt) return;
    if (state.interruptedTurn === agent.turnStartedAt) return;
    state.interruptedTurn = agent.turnStartedAt;
    state.interruptedAt = new Date(now).toISOString() as Timestamp;
    await this.#save(view, true);
    await this.#d.supervisor.interruptTurn(agent.id);
  }

  /** Opens the chat picked up from this one, once, and gives it the held messages. */
  async #moveOn(view: View): Promise<void> {
    const { agent, state } = view;
    const { agents, repos, logger } = this.#d;
    if (state.successor === null) {
      // Stored before the chat exists, so a restart opens no second one.
      state.successor = newAgentId();
      await this.#save(view, false);
      logger.info({ agentId: agent.id, next: state.successor }, 'continuing a chat in a new one');
    }
    const opened = state.successor as AgentId;
    let chat = await repos.agents.findById(opened);
    if (!chat) ({ agent: chat } = await agents.pickUp(agent.id, { agentId: opened }));
    if (chat.closedAt !== null) {
      // It handed off itself, or the owner closed it.
      if (chat.taskId !== null) {
        chat = continuationOf(await repos.agents.listByTasks([chat.taskId]), chat.id) ?? chat;
      }
      if (chat.closedAt !== null) chat = await agents.reopenChat(chat.id);
    }
    const next = chat.id;
    if (overHandoffLimit(chat)) {
      // It is full as well: the messages wait there, for the chat that continues it.
      await repos.handoffGuards.moveHeld(agent.id, next);
      await this.#save(view, true);
      void this.#look(next);
      return;
    }
    await this.#deliverHeld(agent.id, async (input) => {
      // Taken before a crash, for a message that may not have gone out.
      if (state.pickup !== null) await agents.restorePickup(next, state.pickup);
      const taken = await agents.takePickup(next);
      state.pickup = taken?.stored ?? null;
      if (taken) await this.#save(view, false);
      try {
        await this.#deliver(agent.id, next, { ...input, ...(taken && { pickup: taken.pickup }) });
      } catch (err) {
        if (taken) await agents.restorePickup(next, taken.stored);
        throw err;
      }
      state.pickup = null;
    });
    await this.#save(view, true);
  }

  async #deliverHeld(
    agentId: AgentId,
    deliver: (input: InternalMessageInput) => Promise<void>,
  ): Promise<void> {
    const { handoffGuards } = this.#d.repos;
    // Read again after the last: more may have come meanwhile.
    for (;;) {
      const [next] = await handoffGuards.listHeld(agentId);
      if (!next) return;
      try {
        await deliver(next);
      } catch (err) {
        if (!(err instanceof LinkError) || err.code !== 'validation_failed') throw err;
        // Refused for good: the owner gets its text back, and the ones behind it go on.
        this.#d.logger.error({ err, agentId, messageId: next.messageId }, 'message refused');
        await this.#d.notice(
          agentId,
          `A message could not be delivered (${err.message}). It was:\n\n${next.text}`,
        );
      }
      await handoffGuards.release(next.messageId);
    }
  }

  /** `from`: the chat being looked at. A start that keeps failing leaves one notice. */
  #deliver(from: AgentId, to: AgentId, input: InternalMessageInput): Promise<void> {
    return this.#d.supervisor.deliver(to, input, !this.#failed.has(from));
  }

  // Storage and sending

  async #save({ agent, state }: View, settled: boolean): Promise<void> {
    await this.#d.repos.handoffGuards.save({ agentId: agent.id, settled, state });
  }

  async #sendAndClear(view: View): Promise<void> {
    await this.#send(view);
    if (view.state.outgoing?.kind === 'request') view.state.requestedAt = this.#d.clock.now();
    view.state.outgoing = null;
    await this.#save(view, false);
  }

  /** From the agent itself: neither shown as the owner's nor counted as another agent's. */
  async #send({ agent, state }: View): Promise<void> {
    if (state.outgoing === null) return;
    const { messageId, kind, text } = state.outgoing;
    if (kind === 'note') {
      // A turn that ended meanwhile would be followed by one for the note alone.
      const latest = await this.#d.repos.agents.findById(agent.id);
      if (!latest || !IN_TURN.includes(latest.status)) return;
    }
    await this.#deliver(agent.id, agent.id, {
      messageId,
      text,
      attachments: [],
      source: { agentId: agent.id },
      ...(kind === 'request' && { handoff: true }),
    });
  }
}

/** Since the `handoff` call or the end of its turn, whichever is later. */
const sinceCall = (agent: Agent, called: Timestamp, now: number): number =>
  Math.min(since(called, now), since(agent.updatedAt, now));

const since = (at: Timestamp | null, now: number): number =>
  at === null ? Infinity : now - Date.parse(at);
