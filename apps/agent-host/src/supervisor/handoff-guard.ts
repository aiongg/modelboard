import { createHash } from 'node:crypto';
import { continuationOf, HandoffGuardState } from '@modelboard/core';
import type { AgentUseCases, Clock, Repositories, TranscriptReader } from '@modelboard/core';
import {
  HANDOFF_REMINDER_STEP,
  handoffLimits,
  isHandoffTurn,
  isOwnerTyped,
  newAgentId,
  newMessageId,
  overHandoffLimit,
  waitsOnOwner,
} from '@modelboard/shared';
import type {
  Agent,
  AgentEntry,
  AgentId,
  InternalMessageInput,
  MessageId,
  Task,
  Timestamp,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import { LinkError } from '../link/http.ts';
import { PROMPT_TOO_LONG_TEXT } from '../sessions/turn-protocol.ts';
import {
  FULL_CHAT_NOTICE,
  GO_ON_MESSAGE,
  handoffReminder,
  handOffNow,
  limitHandoffRequest,
} from './handoff-texts.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const TICK_MS = 5 * SECOND;
const PROMPT_WAIT_MS = 30 * MINUTE;
/** The owner is in a conversation with the agent for this long after their last message. */
const OWNER_TALK_MS = 15 * MINUTE;
/** Entries searched for the owner's last message. */
const OWNER_TALK_SCAN = 200;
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
/** Messages and turn results read from a transcript's end for those a full chat left undone. */
const UNDONE_SCAN = 100;
/** After this many failed tries to go on in a new chat, the task's owner is told. */
const TELL_AFTER_TRIES = 3;

const IN_TURN: readonly Agent['status'][] = ['running', 'queued', 'awaiting_permission'];

/** Releases (their commits) whose workers remind their agent themselves. */
const SELF_REMINDING = /(?:d0f59385|32d6fe3e|4fca35de)/;

const INITIAL = HandoffGuardState.parse({ phase: 'watching' });

export interface HandoffGuardDeps {
  repos: Repositories;
  transcripts: Pick<TranscriptReader, 'listRecent'>;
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
  ownerTalkMs?: number;
  sizeSettlesMs?: number;
  turnSettlesMs?: number;
}

/** One look at a chat: what is stored about it, as read together. */
interface View {
  agent: Agent;
  task: Task | null;
  state: HandoffGuardState;
  held: InternalMessageInput[];
  now: number;
}

/** The end of a chat's transcript. */
interface Tail {
  /** Its last turn failed because the conversation no longer fits the model's window. */
  full: boolean;
  /** The messages since the last turn that ended otherwise, oldest first. */
  undone: Extract<AgentEntry, { kind: 'user_message' }>[];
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
 *
 * A chat that fills up anyway, or writes no handoff at its limit, goes on without one: a task's
 * at once, one without a task at its next message. The chat that continues it gets what the
 * transcript tells, then the messages the full one did not finish, then the held ones. If that
 * chat fills up before it finished a turn, it is not continued by itself again.
 */
export class HandoffGuard {
  readonly #d: HandoffGuardDeps;
  /** One agent's looks run one after another. */
  readonly #queues = new Map<AgentId, Promise<void>>();
  /** Chats whose last looks failed: how many in a row, and when the next is due. */
  readonly #failed = new Map<AgentId, { times: number; retryAt: number }>();
  #timer: NodeJS.Timeout | null = null;
  #tick: Promise<void> | null = null;
  /** Until when the owner counts as talking with an agent, so its transcript is read once. */
  readonly #talksUntil = new Map<AgentId, number>();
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
   * A turn of the agent ended with an error or without a handoff. `tooLong`: it failed because
   * the conversation no longer fits. True: the task goes on in a new session, so it neither
   * stalled nor stopped.
   */
  async goesOn(agentId: AgentId, tooLong: boolean): Promise<boolean> {
    let goesOn = false;
    await this.#enqueue(agentId, async () => {
      const { repos } = this.#d;
      const agent = await repos.agents.findById(agentId);
      if (!agent) return;
      const state = structuredClone((await repos.handoffGuards.find(agentId))?.state ?? INITIAL);
      if (state.successor !== null || agent.closedAt !== null) {
        goesOn = tooLong || state.ranOut;
        return;
      }
      const task = agent.taskId ? await repos.tasks.findById(agent.taskId) : undefined;
      const atLimit =
        state.phase === 'requested' &&
        isHandoffTurn(agent) &&
        agent.handoff?.turnStartedAt !== state.handoffBefore;
      if (task?.lifecycle !== 'open' || agent.freshStart !== null || !(tooLong || atLimit)) return;
      if (await this.#ranOutAtOnce(agent)) return;
      if (tooLong) {
        state.ranOut = true;
        state.fullTurn = agent.turnStartedAt;
        await repos.handoffGuards.save({ agentId, settled: false, state });
      }
      goesOn = true;
    });
    return goesOn;
  }

  /** A turn of the agent failed because the conversation no longer fits. */
  ranOut(agentId: AgentId): void {
    void this.#enqueue(agentId, async () => {
      const { repos } = this.#d;
      const agent = await repos.agents.findById(agentId);
      const state = structuredClone((await repos.handoffGuards.find(agentId))?.state ?? INITIAL);
      if (!agent || state.successor !== null || agent.closedAt !== null) return;
      state.ranOut = true;
      state.fullTurn = agent.turnStartedAt;
      await repos.handoffGuards.save({ agentId, settled: false, state });
    });
  }

  /**
   * The owner stopped the agent's turn: no handoff follows it, which would go on with the work.
   * The next message brings the handoff.
   */
  ownerStopped(agentId: AgentId): void {
    void this.#enqueue(agentId, async () => {
      const { repos } = this.#d;
      const agent = await repos.agents.findById(agentId);
      if (!agent?.turnStartedAt || !this.#isLarge(agent, null)) return;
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
      const row = await repos.handoffGuards.find(agentId);
      if (row?.state.ranOut !== true) return false;
      if (agent.freshStart !== null || !(await this.#tail(agent, row.state)).full) {
        // Rewound, cleared or moved to a new conversation since: the chat goes on by itself.
        await repos.handoffGuards.remove(agentId);
        return false;
      }
    }
    // Sent again after the agent took it.
    if (await repos.marks.findById(input.messageId as string as never)) return true;
    // Its model and effort are in the agent row, which the next chat copies.
    const message = { ...input };
    delete message.config;
    delete message.midTurn;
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
    if (
      !over &&
      !state.ranOut &&
      held.length === 0 &&
      (state.successor !== null || state.phase === 'written')
    ) {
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
    if (state.ranOut) {
      // What waited in the worker's queue runs, and most likely fails as well.
      await this.#save(view, false);
      return;
    }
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
      await this.#remind(view, usedTokens, settings.remindBusyAboveTokens);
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

  async #remind(view: View, used: number, threshold: number | null): Promise<void> {
    const { agent, state, now } = view;
    if (threshold === null || used < threshold) {
      state.remindedAt = null;
      return;
    }
    if (SELF_REMINDING.test(this.#d.supervisor.workerRelease(agent.id) ?? '')) return;
    const mark = used - ((used - threshold) % HANDOFF_REMINDER_STEP);
    const last = state.remindedAt;
    if (last !== null && used >= last && mark < last + HANDOFF_REMINDER_STEP) return;
    // Below the limit a handoff can wait until the owner's conversation has paused.
    if (agent.taskId !== null && (await this.#ownerTalks(agent, now))) return;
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

  async #ownerTalks(agent: Agent, now: number): Promise<boolean> {
    if (now < (this.#talksUntil.get(agent.id) ?? 0)) return true;
    this.#talksUntil.delete(agent.id);
    const entries = await this.#d.transcripts.listRecent(agent.id, OWNER_TALK_SCAN, [
      'user_message',
    ]);
    const last = entries.findLast(isOwnerTyped);
    if (last === undefined) return false;
    const until = Date.parse(last.createdAt) + (this.#d.ownerTalkMs ?? OWNER_TALK_MS);
    if (now >= until) return false;
    this.#talksUntil.set(agent.id, until);
    return true;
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
    const over = overHandoffLimit(agent);
    const mayBeFull = state.ranOut || (over && (agent.status === 'error' || held.length > 0));
    // An open task went on from the failure (`goesOn`), whatever became of the chat since.
    if (mayBeFull && (agent.freshStart === null || task?.lifecycle === 'open')) {
      if (since(agent.updatedAt, now) < this.#turnSettlesMs) {
        await this.#save(view, false);
        return;
      }
      const tail = await this.#tail(agent, state);
      if (tail.full) {
        await this.#afterRunningOut(view, tail);
        return;
      }
    }
    state.ranOut = false;
    if (!over) {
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
    const stopped = state.stoppedTurn !== null && state.stoppedTurn === agent.turnStartedAt;
    const stays = stopped && held.length === 0;
    const called = await this.#handoffCall(agent, agent.turnStartedAt);
    if (task?.lifecycle === 'open' && called !== null && state.failures === 0 && !stays) {
      if (sinceCall(agent, called, now) < SUCCESSOR_MS) await this.#save(view, false);
      else await this.#notContinued(view);
      return;
    }
    if (task !== null && task.lifecycle !== 'open') {
      // A closed task takes no handoff: a message goes on in a chat picked up from this one.
      if (held.length > 0) await this.#moveOn(view);
      else await this.#save(view, true);
      return;
    }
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
      // A turn that failed after the call starts no session.
      if (!state.ranOut && sinceCall(agent, called, now) < SUCCESSOR_MS)
        await this.#save(view, false);
      else await this.#notContinued(view);
    } else if (since(agent.updatedAt, now) < this.#turnSettlesMs) {
      await this.#save(view, false);
    } else {
      await this.#handoffFailed(view, 'the handoff turn did not call the handoff tool');
    }
  }

  /** The session wrote its handoff, but no session was started from it. */
  async #notContinued(view: View): Promise<void> {
    const { agent, state, held } = view;
    this.#d.logger.warn({ agentId: agent.id }, 'no session continued a handoff');
    state.phase = 'watching';
    if (
      held.length === 0 &&
      state.stoppedTurn !== null &&
      state.stoppedTurn === agent.turnStartedAt
    ) {
      await this.#save(view, true);
      return;
    }
    const tail = await this.#tail(agent, state);
    await this.#goOn(view, tail.full ? tail.undone : []);
  }

  /** The chat is full: no turn of it can succeed, its handoff turn included. */
  async #afterRunningOut(view: View, tail: Tail): Promise<void> {
    const { agent, task, state, held } = view;
    state.phase = 'watching';
    state.ranOut = true;
    const again = await this.#ranOutAtOnce(agent);
    if (held.length === 0 && (task?.lifecycle !== 'open' || again)) {
      await this.#save(view, true);
      return;
    }
    // A message that filled up two chats in a row is not sent to a third.
    await this.#goOn(view, again ? [] : tail.undone);
  }

  /**
   * The one place where it is known that a chat at its limit has no handoff. An open task, or a
   * chat with held messages, goes on in a new chat. Otherwise the handoff is asked for once more,
   * unless the owner stopped it.
   */
  async #handoffFailed(view: View, reason: string): Promise<void> {
    const { agent, state } = view;
    this.#d.logger.warn({ agentId: agent.id, reason }, 'the handoff at the context limit failed');
    state.failures += 1;
    state.handoffBefore = agent.handoff?.turnStartedAt ?? null;
    state.phase = 'watching';
    const stopped = state.stoppedTurn !== null && state.stoppedTurn === agent.turnStartedAt;
    const again = await this.#ranOutAtOnce(agent);
    if (view.held.length > 0 || (view.task?.lifecycle === 'open' && !stopped && !again)) {
      const tail = await this.#tail(agent, state);
      state.ranOut = true;
      await this.#goOn(view, tail.full && !again ? tail.undone : []);
      return;
    }
    const gaveUp = state.failures >= MAX_FAILURES;
    await this.#save(view, gaveUp);
    if (gaveUp) await this.#d.onGaveUp(agent.id, reason);
  }

  // A chat that goes on without a handoff

  get #turnSettlesMs(): number {
    return this.#d.turnSettlesMs ?? TURN_SETTLES_MS;
  }

  async #tail(agent: Agent, state: HandoffGuardState): Promise<Tail> {
    const entries = await this.#d.transcripts.listRecent(agent.id, UNDONE_SCAN, [
      'user_message',
      'turn_result',
    ]);
    const failed = (e: AgentEntry): boolean =>
      e.kind === 'turn_result' && e.isError && PROMPT_TOO_LONG_TEXT.test(e.error ?? '');
    const last = entries.findLast((e) => e.kind === 'turn_result');
    const from = entries.findLastIndex((e) => e.kind === 'turn_result' && !failed(e));
    // A session that ended with the error leaves no turn result.
    const { fullTurn } = state;
    const known =
      fullTurn !== null &&
      fullTurn === agent.turnStartedAt &&
      !agent.rewinds.some((r) => r.at > fullTurn);
    return {
      full: known || (last !== undefined && failed(last)),
      undone: entries.slice(from + 1).filter((e) => e.kind === 'user_message'),
    };
  }

  /** The chat continues one that ran out of context, and has not finished a turn itself. */
  async #ranOutAtOnce(agent: Agent): Promise<boolean> {
    if (agent.parentAgentId === null) return false;
    const { handoffGuards, marks } = this.#d.repos;
    const from = (await handoffGuards.find(agent.parentAgentId))?.state;
    if (from?.ranOut !== true || from.successor !== agent.id) return false;
    const own = await marks.listByAgent(agent.id);
    return !own.some((m) => m.kind === 'turn_result' && m.data['isError'] === false);
  }

  /**
   * Continues the chat in a new one, which gets the messages of `undone` again, under ids made
   * from theirs so that a restart sends none twice, and then the held ones. Without any, it is
   * told to go on.
   */
  async #goOn(view: View, undone: Tail['undone']): Promise<void> {
    const { agent, state, held } = view;
    if (state.successor === null) {
      const known = new Set<string>(held.map((m) => m.messageId));
      const packet = agent.taskId === null ? null : `Task id: ${agent.taskId}. Lifecycle: `;
      const again = undone
        .filter(
          (m) =>
            !m.handoff &&
            m.sent === true &&
            !known.has(m.id) &&
            (m.text.trim() !== '' || m.attachments.length > 0) &&
            // This guard's own notes, and the packet a session starts from.
            !(m.source !== 'user' && 'agentId' in m.source && m.source.agentId === agent.id) &&
            !(packet !== null && m.text.includes(packet)),
        )
        .map((m): InternalMessageInput => ({
          messageId: resentId(m.id),
          text: m.text,
          attachments: m.attachments.map(({ itemId }) => ({ itemId })),
          source: m.source,
        }));
      if (again.length === 0 && held.length === 0) {
        again.push({
          messageId: resentId(agent.id),
          text: GO_ON_MESSAGE,
          attachments: [],
          source: { agentId: agent.id },
        });
      }
      await this.#d.repos.handoffGuards.holdFirst(agent.id, again, this.#d.clock.now());
    }
    await this.#moveOn(view);
  }

  /** Opens the chat that continues this one, whose id is stored already. */
  async #openNext(view: View, agentId: AgentId): Promise<Agent> {
    const { agent, state } = view;
    const { agents, repos, notice, logger } = this.#d;
    if (!state.ranOut) return (await agents.pickUp(agent.id, { agentId })).agent;
    const held = new Set<string>(
      (await repos.handoffGuards.listHeld(agent.id)).map((m) => m.messageId),
    );
    const { undone } = await this.#tail(agent, state);
    const resent = new Set(undone.map((m) => m.id).filter((id) => held.has(resentId(id))));
    const next = (await agents.pickUp(agent.id, { agentId }, { resent })).agent;
    // A machine's chat is shown from the machine's own rows, which the hub does not write.
    if (!(await repos.agents.machineOf([agent.id])).get(agent.id)) {
      await notice(agent.id, FULL_CHAT_NOTICE).catch((err: unknown) => {
        logger.warn({ err, agentId: agent.id }, 'leaving a notice failed');
      });
    }
    return next;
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
    if (next?.closedAt === null && next.turnStartedAt === null && next.status === 'idle') {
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

  async #moveOn(view: View): Promise<void> {
    try {
      await this.#continueInNext(view);
    } catch (err) {
      const { agent } = view;
      // This try is not counted yet.
      if ((this.#failed.get(agent.id)?.times ?? 0) + 1 === TELL_AFTER_TRIES) {
        const why = err instanceof Error ? err.message : String(err);
        await this.#d.onGaveUp(agent.id, `the next session did not start: ${why}`);
      }
      throw err;
    }
  }

  /** Opens the chat picked up from this one, once, and gives it the held messages. */
  async #continueInNext(view: View): Promise<void> {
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
    chat ??= await this.#openNext(view, opened);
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

/** The id under which a message goes out again: always the same one for `id`. */
const resentId = (id: string): MessageId => {
  const hex = createHash('sha256').update(`resent:${id}`).digest('hex');
  const parts = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
  ];
  return [...parts, hex.slice(20, 32)].join('-') as MessageId;
};

/** Since the `handoff` call or the end of its turn, whichever is later. */
const sinceCall = (agent: Agent, called: Timestamp, now: number): number =>
  Math.min(since(called, now), since(agent.updatedAt, now));

const since = (at: Timestamp | null, now: number): number =>
  at === null ? Infinity : now - Date.parse(at);
