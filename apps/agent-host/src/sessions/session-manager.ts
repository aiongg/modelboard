import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { MARK_KINDS, NotFoundError, readAttachments } from '@modelboard/core';
import type {
  AccountDirectory,
  Clock,
  ProjectIo,
  Repositories,
  TranscriptReader,
} from '@modelboard/core';
import {
  accountTitle,
  AGENT_TITLE_MAX,
  configChange,
  DEFAULT_AGENT_TITLE,
  findAccount,
  isHandoffTurn,
  sameAccount,
} from '@modelboard/shared';
import type {
  AccountRef,
  Agent,
  AgentContext,
  AgentFreshStart,
  AgentEntry,
  AgentId,
  AgentUsage,
  AskAnswer,
  AskId,
  BackgroundTask,
  Effort,
  EntryId,
  InternalConfigInput,
  InternalMessageInput,
  MessageSource,
  PermissionDecisionInput,
  PermissionRequestId,
  ProjectId,
  Timestamp,
  WorkerHandoffInput,
  WorkerTaskSignal,
} from '@modelboard/shared';
import type { Logger } from 'pino';
import type {
  AgentRuntime,
  HostTool,
  MessagePrompt,
  PermissionAnswer,
  PermissionAsk,
  RuntimeOutput,
  TaskDetail,
  RuntimeSession,
  TurnResultContent,
} from '../runtime/agent-runtime.ts';
import { HandoffReminder } from './handoff-reminder.ts';
import { openSubtaskKey, remindedBefore } from './open-subtask.ts';
import type { AgentRecords, UserMessageMark } from './agent-records.ts';
import { messageBlockStarts } from '../runtime/agent-runtime.ts';
import { SessionFileIndex } from '../runtime/session-file.ts';
import { joinPrompts, promptText, userPrompt } from './attachments.ts';
import { findBackgroundTask } from './background-lookup.ts';
import type { ProxiedMcpServer } from '../tools/mcp.ts';
import { quotedAgentMessage, quotedOwnerMessage } from '../tools/peer-text.ts';
import { answersIn } from './permission-broker.ts';
import type { PermissionBroker, SettledBy } from './permission-broker.ts';
import { asksForSensitiveFile, readsOwnOutput } from './own-output.ts';
import { anchorAtEnd } from './session-files.ts';
import { readLocalSettings } from '../runtime/local-settings.ts';
import {
  approvalAsk,
  answeredAsk,
  questionAnswers,
  questionAsk,
  settledAnswer,
  userQuestions,
} from './task-asks.ts';
import type { AskContent } from './task-asks.ts';
import { TurnProtocol, USAGE_LIMIT_TEXT } from './turn-protocol.ts';
import type { TurnEnd } from './turn-protocol.ts';
import type { CurrentSession, MarkAnchor, SessionFiles } from './session-files.ts';
import { copiedBytesOf, mergeTranscript, toTranscriptMark } from './transcript-merge.ts';
import {
  accountConfigDirs,
  ensureTranscript,
  sessionConfigDir,
  transcriptPath,
} from './transcripts.ts';
import type { TurnSlotSource } from './turn-slots.ts';

/** How long an interrupted turn may take to wind down before its session is closed. */
const INTERRUPT_GRACE_MS = 10_000;

/** A Stop this soon after the last one is the same tap repeated. */
const STOP_REPEAT_MS = 2_000;
const SHUTDOWN_GRACE_MS = 10_000;
/** Claude Code writes lines shortly after it reports them; how long a turn end waits for them. */
const CONFIRM_ATTEMPTS = 10;
const CONFIRM_RETRY_MS = 100;
/** How long a config reload waits for the agent row to show the change (see `#rowAfter`). */
const ROW_WAIT_MS = 3_000;
const ROW_POLL_MS = 100;

/** At most one write of background-task progress per agent in this time. */
const PROGRESS_WRITE_MS = 5_000;
/** Recent tool calls searched for the call that started a background task. */
const LOOKUP_ENTRIES = 300;

const MARK_KIND_SET: ReadonlySet<string> = new Set(MARK_KINDS);

/** How long queued messages wait after a turn failed at the limit (`AgentState.limitHold`). */
const LIMIT_HOLD_MS = 20_000;

export interface SessionManagerDeps {
  runtime: AgentRuntime;
  records: AgentRecords;
  broker: PermissionBroker;
  repos: Repositories;
  /** Finds the agent's current session file when the manager first sees the agent. */
  files: SessionFiles;
  /** Reads attached agent windows. */
  transcripts: TranscriptReader;
  /** Reads attached files, diffs and GitHub cards. */
  io: (projectId: ProjectId) => Promise<ProjectIo>;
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
  /** The MCP servers the host proxies for an agent's sessions; none when it has no host. */
  mcpFor?: (agentId: AgentId) => Promise<ProxiedMcpServer[]>;
  /** Tells the agent host about a session on a task (turns, stalls, asks). */
  taskSignal?: (agentId: AgentId, signal: WorkerTaskSignal) => void;
  /**
   * Whether the agent's task is an open sub-task, as `openSubtaskKey` answers. Absent: read the
   * local database. A worker on a machine has no tasks there and asks the host.
   */
  openSubtask?: (agentId: AgentId) => Promise<string | null> | undefined;
  /**
   * The `remindBusyAboveTokens` setting. Absent or undefined: read the local database. A worker
   * on a machine asks the host.
   */
  remindBusyAbove?: () => Promise<number | null> | undefined;
  /** Puts a fork's conversation in place when the agent host has not (`makeTranscriptFork`). */
  forkTranscript?: (agentId: AgentId) => Promise<void>;
  /** What a chat's new conversation is told about its earlier one (`buildRestoreContext`). */
  restoreContext: (agent: Agent) => Promise<string>;
  /** Tells the agent host that a turn failed at the account's usage limit. */
  turnLimit?: (agentId: AgentId, resetsAt: Timestamp | null, account: AccountRef | null) => void;
}

interface RunConfig {
  model: string;
  effort: Effort;
  account: AccountRef | null;
}

/** Identifies one opened session; its hooks may still fire after it was replaced. */
interface SessionMarker {
  sessionId: string | null;
  /** Where the session writes its file. */
  configDir: string;
  cwd: string;
  /**
   * The `Agent.freshStart` this new conversation answers, cleared once the session reports its
   * id; null for any other session.
   */
  freshStart: AgentFreshStart | null;
}

interface Live {
  session: RuntimeSession;
  marker: SessionMarker;
  reminder: HandoffReminder;
}

interface TurnOutcome {
  /** The session failed or ended during the turn. */
  error: Error | null;
  result: TurnResultContent | null;
}

/** The message as stored while it waits for the running turn's next step. */
const awaitingStep = (mark: UserMessageMark): UserMessageMark => ({
  ...mark,
  midTurn: true,
  awaitingStep: true,
});

/** The message as stored once the running turn took it in, or it ran as a turn of its own. */
const takenIn = (mark: UserMessageMark): UserMessageMark => ({
  ...mark,
  midTurn: true,
  awaitingStep: false,
});

/** A message sent into the loop's running turn. */
interface MidTurnMessage {
  message: PendingMessage;
  /** As stored before it went into the turn. */
  mark: UserMessageMark;
  /** The transcript shows where the turn took it in. */
  taken: boolean;
}

/** A stored message waiting for its turn. */
interface PendingMessage {
  id: EntryId;
  /** What the model receives: a pickup's context, attached items (with images), the text. */
  prompt: MessagePrompt;
  /** What an untitled agent is named after. */
  titleText: string;
  /** A message another agent sent: its place in their chain (`PEER_HOPS_MAX`). */
  hops?: number;
  /**
   * A handoff request, always a turn of its own. An automatic one is stored as the turn starts
   * and dropped when a message arrives first or the turn cannot start at once, before
   * `notAfter`. One the user asked for (`manual`) is stored as it arrives and waits for its turn
   * like any message; messages after it wait for the next turn.
   */
  handoff?: { manual: false; notAfter: number } | { manual: true };
  /**
   * The user changed the model or effort with this message: it never goes into a running turn,
   * and starts a turn of its own, which applies the change first.
   */
  config?: InternalConfigInput;
}

/** An automatic handoff request waiting for its turn. */
const isAutomaticHandoff = (m: PendingMessage): boolean => m.handoff?.manual === false;

/** A handoff request the user asked for, waiting for its turn. */
const isManualHandoff = (m: PendingMessage): boolean => m.handoff?.manual === true;

/**
 * Takes the messages of the next turn: a handoff request alone, otherwise the messages before
 * the next handoff request or config change.
 */
const takeTurn = (pending: PendingMessage[]): PendingMessage[] => {
  if (pending[0]?.handoff) return pending.splice(0, 1);
  const next = pending.findIndex(
    (m, i) => m.handoff !== undefined || (i > 0 && m.config !== undefined),
  );
  return pending.splice(0, next < 0 ? pending.length : next);
};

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
  /** The account the latest session runs on; a changed `known` applies to the next one. */
  sessionAccount: AccountRef | null = null;
  cancelWait: (() => void) | null = null;
  finishTurn: ((outcome: TurnOutcome) => void) | null = null;
  interrupted = false;
  /** Counts the turns begun, the loop's and the session's own, so a late timer can tell its turn. */
  turns = 0;
  /** A title request is in flight. */
  titling = false;
  restartAfterTurn = false;
  /** The account the chat last moved from, for the note on thinking that stayed behind. */
  movedFrom: { account: AccountRef | null } | null = null;
  idleTimer: NodeJS.Timeout | null = null;
  /** Background tasks the live session reports running, oldest first; they die with the session. */
  tasks = new Map<string, BackgroundTask>();
  /** The background tasks last written for the agent, as JSON; null before the first write. */
  jobsWritten: string | null = null;
  /** Task ids already looked up in the transcript, found or not. */
  tasksLookedUp = new Set<string>();
  /** When progress last caused a write (ms), and the timer that writes what came since. */
  progressWrittenAt = 0;
  progressTimer: NodeJS.Timeout | null = null;
  /** Set up once: the current session file found and the agent tracked in the records. */
  ready: Promise<void> | null = null;
  /** The Claude session the agent is in and its file, to confirm live entries against. */
  session: CurrentSession = { ordinal: null, index: null };
  /** The messages of the latest prompt, which a new session claims. */
  sentIds: EntryId[] = [];
  confirming: Promise<void> = Promise.resolve();
  /** The live session says it is working: on a turn the loop sent, or on one of its own. */
  busy = false;
  /**
   * The largest `hops` of the agent messages that started the latest turn or joined it, 0 when
   * none did. A turn the session starts by itself goes on from the turn before it.
   */
  turnHops = 0;
  /**
   * The session is working on a turn it started by itself, after a background task finished.
   * Outside the loop's turns, this turn owns the agent's status.
   */
  unprompted = false;
  /** The live session's protocol bookkeeping when the agent is a session on a task. */
  protocol: TurnProtocol | null = null;
  /** The usage limit stopped a request of the running turn; `resetsAt` when known. */
  limitHit: { resetsAt: Timestamp | null } | null = null;
  /**
   * A turn the session started by itself failed at the usage limit: the host hears it
   * (`turnLimit`) once the agent is idle, as it moves only chats between turns.
   */
  unpromptedLimit: { resetsAt: Timestamp | null; account: AccountRef | null } | null = null;
  /**
   * After a turn failed at the usage limit, queued messages wait for the host to move the chat
   * (a config reload) or for `LIMIT_HOLD_MS`, rather than fail on the same account.
   */
  limitHold: { done: Promise<void>; release: () => void } | null = null;
  /**
   * The loop's running turn takes the user's messages as they arrive (`UserPrompt.midTurn`): it
   * was sent, is no handoff, and has no result yet.
   */
  takesMessages = false;
  /** The loop's running turn answers a handoff request. */
  handoffTurn = false;
  /** Messages sent into the loop's current turn, with their marks. */
  midTurn = new Map<EntryId, MidTurnMessage>();
  /**
   * The turn the user last stopped (`turns`) and when (ms), to ignore repeated taps. `followOn`:
   * the turn now runs a message that Stop left, which a tap soon after the Stop must not stop.
   */
  stopped: { turn: number; at: number; followOn: boolean } | null = null;
  /**
   * The loop's turn took messages mid-turn and has a result, but the session is still busy: it
   * runs the messages it had not taken in as a turn of its own, which the loop's turn includes.
   * The next output starts that turn.
   */
  afterResult = false;
  /** The latest result of such a turn, held until the session is idle. */
  heldResult: TurnResultContent | null = null;
  /** Results of the loop's turn on their way to the records; it ends after they land. */
  landing = 0;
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

/** The loop's turn ends without a new result: it ends with the one it holds. */
const NO_OUTCOME: TurnOutcome = { error: null, result: null };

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
 * idle for `idleTimeoutMs`, then resumed by Claude session id. A message the user sends while a
 * turn runs goes to that turn, which takes it in at its next step. Other messages that arrive
 * while the agent is busy wait and go together as the next turn. At most `slots` turns run at
 * once; the rest are `queued`.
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
    // A worker starting for the message knows the config the change came from.
    const state = this.#state(agentId, input.config?.before ?? agent);
    const received = state.receiving.then(() => this.#receive(agent, state, input));
    state.receiving = received.catch(() => undefined);
    await received;
  }

  /** Stores the message with a snapshot of its attachments and queues it for a turn. */
  async #receive(agent: Agent, state: AgentState, input: InternalMessageInput): Promise<void> {
    const { records, repos, transcripts, io } = this.#d;
    const entryId = input.messageId as string as EntryId;
    if (this.#seenMessages.has(entryId) || (await repos.marks.findById(entryId))) return;
    if (input.handoff === true && (state.handoffTurn || state.pending.some(isManualHandoff))) {
      // One request at a time: another tab or an earlier client asked again.
      this.#seenMessages.add(entryId);
      await this.#notice(agent.id, state, 'A handoff is already requested.');
      return;
    }
    const { snapshots: attachments, images } = await readAttachments(
      { repos, transcripts, io },
      agent.projectId,
      input.attachments.map((a) => a.itemId),
    );
    const quoted = await this.#quotedAgentMessage(entryId, input.text, input.source);
    this.#seenMessages.add(entryId);
    const mark: UserMessageMark = {
      id: entryId,
      kind: 'user_message',
      text: input.text,
      source: input.source,
      attachments,
      pickup: input.pickup ?? null,
      handoff: input.handoff === true,
      manualHandoff: input.handoff === true,
      midTurn: false,
    };
    // Written as going into the turn right away, so it never shows as queued first.
    let intoTurn: boolean;
    try {
      await this.#ready(agent.id, state);
      intoTurn = input.handoff !== true && input.config === undefined && this.#takesNow(state);
      await records.writeMark(agent.id, intoTurn ? awaitingStep(mark) : mark);
    } catch (err) {
      // Not stored: a retry must go through.
      this.#seenMessages.delete(entryId);
      throw err;
    }
    if (this.#closing) return;
    // The chat goes on: an automatic handoff waiting for its turn is moot.
    state.pending = state.pending.filter((m) => !isAutomaticHandoff(m));
    const titles = attachments.flatMap(({ item }) => (item ? [item.title] : []));
    const message: PendingMessage =
      input.handoff === true
        ? { id: entryId, prompt: input.text, titleText: '', handoff: { manual: true } }
        : {
            id: entryId,
            prompt: userPrompt(
              quoted?.text ?? input.text,
              attachments,
              input.pickup ?? null,
              images,
            ),
            titleText: input.titleText ?? (input.text === '' ? titles.join('\n') : input.text),
            ...(quoted && { hops: quoted.hops }),
            ...(input.config && { config: input.config }),
          };
    if (await this.#sendMidTurn(agent.id, state, message, mark, intoTurn)) {
      return;
    }
    state.pending.push(message);
    state.looping ??= this.#loop(agent.id, state);
  }

  /**
   * Sends a message, the user's or another agent's, to the loop's running turn, which takes it
   * in at its next step.
   * Returns false when the turn cannot take it: the message then waits for the next turn.
   */
  async #sendMidTurn(
    agentId: AgentId,
    state: AgentState,
    message: PendingMessage,
    mark: UserMessageMark,
    /** The mark was written as going into the turn. */
    written: boolean,
  ): Promise<boolean> {
    const live = state.live;
    const takes = (): boolean => this.#takesNow(state) && state.live === live;
    const { records, logger } = this.#d;
    // Messages waiting for the next turn keep their order ahead of this one.
    if (live === null || message.handoff || message.config || !takes()) {
      if (written) await records.updateMark(agentId, mark);
      return false;
    }
    // Recorded before it goes, so the transcript never shows it twice or as queued.
    try {
      await records.placeMidTurnMessage(agentId, message.id);
      if (!written) await records.updateMark(agentId, awaitingStep(mark));
    } catch (err) {
      logger.warn({ err, agentId }, 'recording a message for the running turn failed');
      await records.updateMark(agentId, mark).catch(() => undefined);
      return false;
    }
    if (!takes()) {
      await records.updateMark(agentId, mark);
      return false;
    }
    state.midTurn.set(message.id, { message, mark, taken: false });
    state.sentIds.push(message.id);
    // An agent's message joins the chain this turn answers.
    state.turnHops = Math.max(state.turnHops, message.hops ?? 0);
    live.session.send({ uuid: message.id, messages: [message.prompt], midTurn: true });
    return true;
  }

  /** The loop's running turn would take a message sent now. */
  #takesNow(state: AgentState): boolean {
    return state.live !== null && state.takesMessages && state.pending.length === 0;
  }

  /**
   * Messages sent mid-turn that the session file shows the turn took in move to where it took
   * them in: after what was published before this call, ahead of what is published after it.
   */
  #placeTaken(agentId: AgentId, state: AgentState): void {
    const index = state.session.index;
    if (index === null || ![...state.midTurn.values()].some((m) => !m.taken)) return;
    this.#d.records
      .takeIn(agentId, async () => {
        await index.update();
        const taken: UserMessageMark[] = [];
        for (const [id, sent] of state.midTurn) {
          if (sent.taken || index.userLine(id)?.midTurn !== true) continue;
          sent.taken = true;
          taken.push(takenIn(sent.mark));
        }
        return taken;
      })
      .catch((err: unknown) => {
        this.#d.logger.warn({ err, agentId }, 'placing messages the turn took in failed');
      });
  }

  /** Forgets the messages sent mid-turn that the session file shows a turn took in. */
  async #dropTaken(agentId: AgentId, state: AgentState): Promise<void> {
    const index = state.session.index;
    if (state.midTurn.size === 0 || index === null) return;
    await index.update().catch((err: unknown) => {
      this.#d.logger.warn({ err, agentId }, 'reading the session file failed');
    });
    const unplaced: UserMessageMark[] = [];
    for (const [id, sent] of state.midTurn) {
      if (index.userLine(id)?.midTurn !== true) continue;
      state.midTurn.delete(id);
      if (!sent.taken) unplaced.push(takenIn(sent.mark));
    }
    this.#publishTaken(agentId, unplaced);
  }

  /**
   * The session answers `sent`'s prompt line. Of the `earlier` messages, those with no line of
   * their own (a step's `queued_command`) are on that line, ahead of `sent`: their marks point
   * at it, each from its block. Returns the marks to show as taken in, in line order.
   */
  async #placeJoined(
    state: AgentState,
    sent: MidTurnMessage,
    earlier: readonly MidTurnMessage[],
  ): Promise<UserMessageMark[]> {
    const index = state.session.index;
    const lineUuid = sent.message.id;
    // The file is written in order: once the prompt's line is in, every line before it is.
    for (let attempt = 1; index && attempt <= CONFIRM_ATTEMPTS; attempt++) {
      await index.update();
      if (index.userLine(lineUuid) !== undefined) break;
      await delay(CONFIRM_RETRY_MS);
    }
    const joined = earlier.filter((m) => index?.userLine(m.message.id) === undefined);
    if (joined.length > 0) {
      const line = [...joined, sent];
      const starts = messageBlockStarts(line.map((m) => m.message.prompt));
      await Promise.all(
        line.map((m, i) =>
          this.#d.repos.marks.setClaudeRef(m.message.id, lineUuid, starts[i] ?? 0),
        ),
      );
    }
    return [...earlier, sent].filter((m) => !m.taken).map((m) => takenIn(m.mark));
  }

  /** Taken in after the last check: the transcript stops showing them as waiting. */
  #publishTaken(agentId: AgentId, marks: UserMessageMark[]): void {
    if (marks.length === 0) return;
    this.#d.records
      .takeIn(agentId, () => Promise.resolve(marks))
      .catch((err: unknown) => {
        this.#d.logger.warn({ err, agentId }, 'placing messages the turn took in failed');
      });
  }

  /**
   * The session ended: messages sent mid-turn that it never took in or ran go out as the next
   * turn, ahead of the messages waiting.
   */
  #requeueUntaken(agentId: AgentId, state: AgentState): void {
    if (state.midTurn.size === 0) return;
    const sent = [...state.midTurn.values()];
    state.midTurn.clear();
    const index = state.session.index;
    const requeue = async (): Promise<void> => {
      await index?.update();
      const untaken = sent.filter(({ message }) => index?.userLine(message.id) === undefined);
      this.#publishTaken(
        agentId,
        sent.filter((m) => !m.taken && !untaken.includes(m)).map((m) => takenIn(m.mark)),
      );
      if (untaken.length === 0) return;
      for (const { mark } of untaken) await this.#d.records.updateMark(agentId, mark);
      state.pending.unshift(...untaken.map(({ message }) => message));
      if (!this.#closing) state.looping ??= this.#loop(agentId, state);
    };
    requeue().catch((err: unknown) => {
      this.#d.logger.error({ err, agentId }, 'requeueing messages sent mid-turn failed');
    });
  }

  /**
   * A message another agent sent with `agent_send`, quoted with its sender, and its hops; null
   * for the user's, and for the first prompt of an agent another agent opened for the user. A
   * relayed owner message is quoted as the owner's (`quotedOwnerMessage`).
   */
  async #quotedAgentMessage(
    id: EntryId,
    text: string,
    source: MessageSource,
  ): Promise<{ text: string; hops: number } | null> {
    if (source === 'user' || !('peer' in source || source.agentSend === true)) return null;
    // The host fills the title in for an agent on a machine, whose database has no sender row.
    const title =
      'peer' in source
        ? null
        : (source.title ?? (await this.#d.repos.agents.findById(source.agentId))?.title ?? null);
    const quote = 'peer' in source ? undefined : source.ownerQuote;
    return {
      text: quote
        ? quotedOwnerMessage(id, { agentId: source.agentId, title }, quote, text)
        : quotedAgentMessage(id, source, title, text),
      hops: source.hops ?? 1,
    };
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
    // The request is a mark: it needs the agent tracked from its session file.
    await this.#ready(agentId, state);
    const agent = await records.get(agentId);
    if (
      agent.status !== 'idle' ||
      agent.closedAt !== null ||
      agent.claudeSessionId === null ||
      agent.lastActivityAt !== input.afterActivityAt ||
      isHandoffTurn(agent) ||
      // The session may have started work of its own meanwhile.
      !quiet()
    ) {
      return false;
    }
    state.pending.push({
      id: input.messageId as string as EntryId,
      prompt: input.text,
      titleText: '',
      handoff: { manual: false, notAfter },
    });
    state.looping ??= this.#loop(agentId, state);
    return true;
  }

  async interrupt(agentId: AgentId): Promise<void> {
    await this.#d.records.get(agentId);
    const state = this.#states.get(agentId);
    if (!state) return;
    if (state.phase === 'waiting') {
      const dropped = state.pending.splice(0);
      const messages = dropped.filter((m) => !m.handoff).length;
      const unsent = messages > 0 ? ` ${plural(messages, 'queued message')} not sent.` : '';
      const handoff = dropped.some(isManualHandoff) ? ' Handoff cancelled.' : '';
      state.cancelWait?.();
      await this.#notice(agentId, state, `Stopped before it started.${unsent}${handoff}`);
    } else if (state.phase === 'running' || state.unprompted) {
      // A repeated tap must not stop the turn that runs what the first Stop left.
      const now = Date.parse(this.#d.clock.now());
      const last = state.stopped;
      if (last?.turn === state.turns && (!last.followOn || now - last.at < STOP_REPEAT_MS)) return;
      state.stopped = { turn: state.turns, at: now, followOn: false };
      // Messages queued behind the turn stay: they go out together as the next turn. Handoff
      // requests go: Stop is how the user takes one back.
      const handoffTurn = state.handoffTurn;
      const queued = state.pending.length;
      state.pending = state.pending.filter((m) => !isManualHandoff(m));
      const cancelled = handoffTurn || state.pending.length < queued;
      await this.#interruptTurn(agentId, state, 'The user interrupted the turn.');
      await this.#notice(
        agentId,
        state,
        handoffTurn
          ? 'Handoff cancelled.'
          : cancelled
            ? 'Interrupted. Handoff cancelled.'
            : 'Interrupted.',
      );
    }
  }

  /** The agent was stopped (its chat closed): end its turn and its session. */
  async stop(agentId: AgentId): Promise<void> {
    await this.#d.records.get(agentId);
    const state = this.#states.get(agentId);
    if (!state) return;
    state.pending = [];
    // Never to run: they no longer wait for a step of this turn.
    for (const { mark, taken } of state.midTurn.values()) {
      if (!taken) this.#d.records.updateMark(agentId, mark).catch(() => undefined);
    }
    state.midTurn.clear();
    const wasActive = state.phase !== 'idle' || state.unprompted;
    state.cancelWait?.();
    if (state.phase === 'running' || state.unprompted) {
      state.interrupted = true;
      this.#d.broker.denyAll(agentId, 'The agent was stopped.');
    }
    this.#closeLive(agentId, state);
    if (wasActive) await this.#notice(agentId, state, 'Stopped: the chat was closed.');
  }

  /**
   * The agent row's model, effort or account changed. `input.before` stands in for what the
   * worker knew when it has not read the row yet.
   */
  async reloadConfig(
    agentId: AgentId,
    input: InternalConfigInput = { before: null, after: null },
  ): Promise<void> {
    const state = this.#state(agentId);
    try {
      await this.#applyConfig(agentId, state, input);
    } finally {
      // The host moved the chat after a limit, or chose not to: queued messages go on.
      state.limitHold?.release();
    }
  }

  /** The account's login email, else its name. */
  async #accountTitle(ref: AccountRef): Promise<string> {
    const found = findAccount(await this.#d.accounts.list(), ref);
    return found === undefined ? ref : accountTitle(found);
  }

  /** The same login on this computer (`sameAccount`); unequal when its accounts can't be listed. */
  async #sameAccount(a: AccountRef | null, b: AccountRef | null): Promise<boolean> {
    if (a === b) return true;
    return sameAccount(await this.#d.accounts.list().catch(() => []), a, b);
  }

  async #applyConfig(
    agentId: AgentId,
    state: AgentState,
    input: InternalConfigInput,
  ): Promise<void> {
    const { records, logger } = this.#d;
    const agent = await this.#rowAfter(agentId, input.after);
    await this.#ready(agentId, state);
    const known = state.known;
    state.known = { model: agent.model, effort: agent.effort, account: agent.account };
    const before = known ?? input.before;
    if (before === null) return;
    const change = configChange(before, agent);
    if (change) {
      await records.configNotice(agentId, change);
      this.#scheduleConfirm(agentId, state);
    }
    const accountChanged = !(await this.#sameAccount(agent.account, before.account));
    if (accountChanged) {
      state.movedFrom = { account: before.account };
      await this.#notice(
        agentId,
        state,
        input.reason ??
          `Account changed to ${agent.account === null ? 'the active account' : await this.#accountTitle(agent.account)}.`,
      );
    }
    // Without a known config the worker has no session open on the old one.
    if (known === null) return;
    const live = state.live;
    if (change?.model && live) {
      await live.session.setModel(agent.model).catch((err: unknown) => {
        logger.warn({ err, agentId }, 'setModel failed; the session restarts');
        state.restartAfterTurn = true;
      });
    }
    if (change?.effort || !(await this.#sameAccount(agent.account, known.account))) {
      state.restartAfterTurn = true;
    }
    if (state.restartAfterTurn && state.phase === 'idle' && !state.unprompted) {
      state.restartAfterTurn = false;
      this.#closeLive(agentId, state);
    }
  }

  /**
   * The agent row, once it shows `after`. A worker on a machine reads the copy the hub's config
   * push writes, which can land after the hub's reload reaches the worker; past `ROW_WAIT_MS`
   * the row as it is, and the next turn's `#checkLive` applies it.
   */
  async #rowAfter(agentId: AgentId, after: InternalConfigInput['after']): Promise<Agent> {
    const deadline = Date.now() + ROW_WAIT_MS;
    for (;;) {
      const agent = await this.#d.records.get(agentId);
      const shows =
        after === null ||
        (agent.model === after.model &&
          agent.effort === after.effort &&
          agent.account === after.account);
      if (shows || Date.now() >= deadline) return agent;
      await delay(ROW_POLL_MS);
    }
  }

  /**
   * Before a turn on the open session: marks it to reopen when it no longer fits the agent row:
   * a config change whose reload came before the row (see `#rowAfter`) applies here, with its
   * notice, and a session open in another config dir than its account's (an account change
   * this worker never saw, or a null account whose machine changed its active login) resumes
   * in the account's dir.
   */
  async #checkLive(agentId: AgentId, state: AgentState): Promise<void> {
    const { records, accounts, defaultConfigDir, logger } = this.#d;
    const agent = await records.get(agentId);
    // A chat that became a task since its session opened reopens it on the task protocol.
    if (state.protocol === null && agent.taskId !== null) state.restartAfterTurn = true;
    // A switched chat's turn starts afresh, or hands off on the account it ran on.
    if (agent.freshStart !== null) return;
    await this.#applyConfig(agentId, state, { before: null, after: null });
    const live = state.live;
    if (!live || state.restartAfterTurn) return;
    const dir = (await sessionConfigDir(accounts, agent.account, logger)) ?? defaultConfigDir;
    if (dir === live.marker.configDir) return;
    logger.info(
      { agentId, account: agent.account, from: live.marker.configDir, to: dir },
      'the open session runs in another config dir than its account; it reopens there',
    );
    await this.#notice(
      agentId,
      state,
      `Moved the conversation to ${agent.account ?? 'the active account'}: it was running in ` +
        `${live.marker.configDir}.`,
    );
    state.restartAfterTurn = true;
  }

  decidePermission(
    agentId: AgentId,
    requestId: PermissionRequestId,
    decision: PermissionDecisionInput,
    via: 'owner' | 'ask' = 'owner',
    answer?: AskAnswer,
  ): boolean {
    return this.#d.broker.decide(agentId, requestId, decision, via, answer);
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

  /** The latest turn's `turnHops`: what its `agent_send` calls build on. */
  turnHops(agentId: AgentId): number {
    return this.#states.get(agentId)?.turnHops ?? 0;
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
      state.limitHold?.release();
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

  /** After an account move, Claude can't use the thinking the old account wrote: one quiet line. */
  async #thinkingNotice(agentId: AgentId, state: AgentState): Promise<void> {
    const from = state.movedFrom?.account ?? null;
    const label = from === null ? 'the previous account' : await this.#accountTitle(from);
    await this.#notice(
      agentId,
      state,
      `Earlier thinking stays with ${label}; this turn rereads the chat.`,
    );
  }

  /** Holds the queue after a turn failed at the limit (`AgentState.limitHold`). */
  #holdAfterLimit(state: AgentState): void {
    state.limitHold?.release();
    let resolve!: () => void;
    const done = new Promise<void>((r) => {
      resolve = r;
    });
    const release = (): void => {
      clearTimeout(timer);
      if (state.limitHold?.done === done) state.limitHold = null;
      resolve();
    };
    const timer = setTimeout(release, LIMIT_HOLD_MS);
    timer.unref();
    state.limitHold = { done, release };
  }

  async #loop(agentId: AgentId, state: AgentState): Promise<void> {
    const { records, slots, logger } = this.#d;
    try {
      while (state.pending.length > 0 && !this.#closing) {
        if (state.limitHold) {
          await state.limitHold.done;
          continue;
        }
        state.phase = 'waiting';
        state.interrupted = false;
        this.#clearIdle(state);
        const slot = await slots.acquire();
        state.cancelWait = slot.cancel;
        // Interrupted while the request was on its way.
        if (state.pending.length === 0) slot.cancel();
        const first = state.pending[0];
        if (first && isAutomaticHandoff(first) && !slot.immediate) {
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
        state.turns++;
        state.unprompted = false;
        state.limitHit = null;
        state.unpromptedLimit = null;
        // The turn of a message that changed the model or effort runs on the new ones.
        const config = state.pending[0]?.config;
        if (config) await this.#applyConfig(agentId, state, config);
        if (state.live) await this.#checkLive(agentId, state);
        if (state.restartAfterTurn) {
          state.restartAfterTurn = false;
          this.#closeLive(agentId, state);
        }
        let handoff = state.pending[0]?.handoff;
        if (handoff?.manual === false && !(await this.#openForHandoff(agentId, state))) {
          slots.release();
          state.pending = state.pending.filter((m) => !isAutomaticHandoff(m));
          state.phase = 'idle';
          if (state.pending.length === 0) this.#afterIdle(agentId, state);
          continue;
        }
        // A message that came while the session opened replaced the handoff.
        handoff = state.pending[0]?.handoff;
        let outcome: TurnOutcome;
        try {
          // A message arriving from here on waits for the next turn.
          const handoffMessages = handoff ? takeTurn(state.pending) : [];
          state.handoffTurn = handoff !== undefined;
          const request = handoffMessages[0];
          if (handoff && request) {
            if (!handoff.manual) {
              await records.writeMark(agentId, {
                id: request.id,
                kind: 'user_message',
                text: promptText(request.prompt),
                source: 'user',
                attachments: [],
                pickup: null,
                handoff: true,
                manualHandoff: false,
                midTurn: false,
              });
            }
            const manual = handoff.manual;
            await records.updateRuntime(agentId, (agent, now) => ({
              status: 'running',
              handoff: { turnStartedAt: now, afterActivityAt: agent.lastActivityAt, manual },
            }));
          } else {
            await records.setStatus(agentId, 'running');
          }
          // A handoff never starts a new conversation: its request is about the earlier one.
          const fresh = handoff === undefined ? await this.#freshStart(agentId, state) : null;
          const live = await this.#ensureLive(
            agentId,
            state,
            handoff !== undefined,
            fresh?.freshStart ?? null,
          );
          this.#startTaskTurn(agentId, state, true);
          const done = new Promise<TurnOutcome>((resolve) => {
            state.finishTurn = resolve;
          });
          const messages = handoff ? handoffMessages : takeTurn(state.pending);
          const ids = messages.map((m) => m.id);
          state.turnHops = Math.max(0, ...messages.map((m) => m.hops ?? 0));
          // The prompt's line in the session file takes the first message's id as its uuid.
          const lineUuid = ids[0];
          if (lineUuid === undefined) throw new Error('No message to send');
          const prompts = messages.map((m) => m.prompt);
          // The summary goes to the model only; the transcript shows what the owner typed.
          const [firstPrompt] = prompts;
          if (fresh && firstPrompt !== undefined) {
            prompts[0] = joinPrompts([fresh.context, firstPrompt]);
          }
          const starts = messageBlockStarts(prompts);
          await records.placeUserMessages(
            agentId,
            ids.map((id, i) => ({ id, blockIndex: starts[i] ?? 0 })),
            lineUuid,
          );
          state.sentIds = ids;
          live.session.send({ uuid: lineUuid, messages: prompts });
          state.takesMessages = handoff === undefined;
          const titleText = messages.map((m) => m.titleText).join('\n\n');
          void this.#titleIfUntitled(agentId, state, live.session, titleText);
          outcome = await done;
        } catch (err) {
          state.pending = [];
          outcome = { error: toError(err), result: null };
        } finally {
          slots.release();
          state.phase = 'idle';
          state.takesMessages = false;
          state.handoffTurn = false;
          state.afterResult = false;
        }
        await this.#afterTurn(agentId, state, outcome, handoff).catch((err: unknown) => {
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
   * A failed or interrupted handoff turn keeps `lastActivityAt`: the prompt cache may not have
   * been refreshed, and the chat offers no handoff. A failed automatic one leaves the agent idle,
   * its notice is enough.
   */
  async #afterTurn(
    agentId: AgentId,
    state: AgentState,
    outcome: TurnOutcome,
    handoff: PendingMessage['handoff'],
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
    const status = failed && handoff?.manual !== false ? 'error' : this.#statusAfterLoop(state);
    const handedOff = !failed && result !== null && !result.isError && !state.interrupted;
    await records.updateRuntime(agentId, (agent) => ({
      status,
      lastActivityAt: handoff !== undefined && !handedOff ? agent.lastActivityAt : clock.now(),
      ...(context !== null && { context }),
      ...(result !== null && { usage: addUsage(agent.usage, result) }),
    }));
    const error = outcome.error?.message ?? (result?.isError === true ? result.error : null);
    const atLimit = state.limitHit !== null || (error != null && USAGE_LIMIT_TEXT.test(error));
    if (failed && atLimit && handoff === undefined && this.#d.turnLimit) {
      this.#holdAfterLimit(state);
      this.#d.turnLimit(agentId, state.limitHit?.resetsAt ?? null, state.sessionAccount);
    }
    state.limitHit = null;
    if (!state.unprompted) this.#afterIdle(agentId, state);
  }

  /**
   * The loop left a turn or a wait. A session still working goes on with a turn of its own (its
   * result came before it was done, or a background task finished); otherwise the agent is idle.
   */
  #statusAfterLoop(state: AgentState): 'running' | 'idle' {
    const was = state.unprompted;
    state.unprompted = state.busy && state.live !== null;
    if (state.unprompted && !was) {
      // A turn of its own: an interrupt of the loop's turn says nothing about it.
      state.turns++;
      state.interrupted = false;
    }
    return state.unprompted ? 'running' : 'idle';
  }

  /** A turn the session started by itself began: it holds the status until the session is idle. */
  #beginUnprompted(agentId: AgentId, state: AgentState): void {
    if (state.unprompted) return;
    state.unprompted = true;
    state.turns++;
    this.#clearIdle(state);
    // An interrupt of an earlier turn says nothing about this one.
    state.interrupted = false;
    this.#startTaskTurn(agentId, state, false);
    this.#d.records.setStatus(agentId, 'running').catch((err: unknown) => {
      this.#d.logger.error({ err, agentId }, 'recording a turn of the session failed');
    });
  }

  #endUnprompted(agentId: AgentId, state: AgentState): void {
    if (!state.unprompted) return;
    state.unprompted = false;
    const limit = state.unpromptedLimit;
    state.unpromptedLimit = null;
    this.#d.records
      .setStatus(agentId, 'idle')
      .then(() => {
        if (limit) this.#d.turnLimit?.(agentId, limit.resetsAt, limit.account);
      })
      .catch((err: unknown) => {
        this.#d.logger.error({ err, agentId }, 'recording the end of a turn failed');
      });
    this.#afterIdle(agentId, state);
  }

  /** A turn the session started by itself ended; at the usage limit, the host is told when idle. */
  #noteUnpromptedLimit(state: AgentState, result: TurnResultContent): void {
    const limit = state.limitHit;
    state.limitHit = null;
    if (!state.unprompted || !result.isError || state.interrupted || !this.#d.turnLimit) return;
    if (limit === null && !USAGE_LIMIT_TEXT.test(result.error ?? '')) return;
    this.#holdAfterLimit(state);
    state.unpromptedLimit = { resetsAt: limit?.resetsAt ?? null, account: state.sessionAccount };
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
   * seqs (published as `agent.rekeyed`) and leave the tail.
   */
  async #confirm(agentId: AgentId, state: AgentState): Promise<void> {
    const { records, repos } = this.#d;
    const { ordinal, index, copiedBytes } = state.session;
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
    const merged = mergeTranscript({
      agentId,
      bands: [{ ordinal, file: index, copiedBytes }],
      marks: marks.map(toTranscriptMark),
      live: records.liveEntries(agentId),
    });
    // A message still waiting for the turn's next step has no place yet: it moves when taken in.
    const placed = merged.filter((e) => !(e.kind === 'user_message' && e.awaitingStep === true));
    const keys = new Map<string, number>(placed.map((e) => [e.id, e.seq]));
    await records.rekey(agentId, keys, (e) => MARK_KIND_SET.has(e.kind) || inFile(index, e));
  }

  /**
   * A chat an account switch moved while its context was large (`Agent.freshStart`): its open
   * session closes, a notice says so, and the turn starts a new conversation on the chat's
   * account with `context` ahead of its first message. Null for any other chat.
   */
  async #freshStart(
    agentId: AgentId,
    state: AgentState,
  ): Promise<{ freshStart: AgentFreshStart; context: string } | null> {
    const { records } = this.#d;
    const agent = await records.get(agentId);
    if (agent.freshStart === null) return null;
    this.#closeLive(agentId, state);
    const label =
      agent.account === null ? 'the active account' : await this.#accountTitle(agent.account);
    await records.notice(
      agentId,
      `Started a new conversation on ${label}, with a summary of the earlier one: its context ` +
        'was large.',
    );
    return { freshStart: agent.freshStart, context: await this.#d.restoreContext(agent) };
  }

  /**
   * `forHandoff`: fail instead of starting a new conversation when there is no earlier one; a
   * chat an account switch moved resumes it on the account it ran on. `freshStart`: start a new
   * conversation for it.
   */
  async #ensureLive(
    agentId: AgentId,
    state: AgentState,
    forHandoff = false,
    freshStart: AgentFreshStart | null = null,
  ): Promise<Live> {
    if (state.live) return state.live;
    const { records, repos, accounts, runtime, broker, defaultConfigDir } = this.#d;
    let agent = await records.get(agentId);
    if (agent.forkedFrom !== null && agent.claudeSessionId === null && this.#d.forkTranscript) {
      await this.#d.forkTranscript(agentId);
      agent = await records.get(agentId);
    }
    const project = await repos.projects.findById(agent.projectId);
    if (!project) throw new NotFoundError('project', agent.projectId);
    const account = forHandoff && agent.freshStart !== null ? agent.freshStart.from : agent.account;
    const configDir = await sessionConfigDir(accounts, account, this.#d.logger);
    const targetDir = configDir ?? defaultConfigDir;
    let resume = freshStart === null ? agent.claudeSessionId : null;
    if (forHandoff && resume === null) throw new Error('The chat has no conversation to hand off');
    if (resume !== null) {
      const sessions = await repos.sessions.listByAgent(agentId);
      const found = await ensureTranscript(
        resume,
        project.path,
        targetDir,
        await accountConfigDirs(accounts, defaultConfigDir, this.#d.logger),
        sessions.find((s) => s.claudeSessionId === resume)?.configDir ?? null,
      );
      if (found) {
        await this.#enterSession(agentId, state, resume, targetDir, project.path);
      } else {
        if (forHandoff) throw new Error('The earlier conversation was not found');
        await records.notice(agentId, 'The earlier conversation was not found; starting anew.');
        resume = null;
      }
    }
    state.known = { model: agent.model, effort: agent.effort, account };
    state.sessionAccount = account;
    const marker: SessionMarker = {
      sessionId: resume,
      configDir: targetDir,
      cwd: project.path,
      freshStart,
    };
    // A session on a task reports its turns to the host, and the project's local hooks (an
    // issue tracker's prompts and stop checks) stay out of it.
    const protocol =
      agent.taskId === null
        ? null
        : new TurnProtocol(
            () => this.#openSubtask(agentId),
            () => remindedBefore(this.#d.repos, this.#d.logger, agentId),
          );
    state.protocol = protocol;
    const localSettings = protocol === null ? null : await readLocalSettings(project.path);
    const reminder = new HandoffReminder(() => this.#remindBusyAbove(), protocol !== null);
    const session = runtime.openSession(
      {
        cwd: project.path,
        model: agent.model,
        effort: agent.effort,
        resume,
        configDir,
        systemPromptAppend: this.#d.systemPromptAppend,
        tools: this.#d.toolsFor(agentId),
        mcpServers: (await this.#d.mcpFor?.(agentId)) ?? [],
        usageBaseline: resume === null ? null : agent.usage,
        canUseTool: (ask) => {
          const request = (): Promise<PermissionAnswer> =>
            protocol === null
              ? broker.request(agentId, ask, { anchor: this.#permissionAnchor(ask) })
              : this.#taskPermission(agentId, ask);
          if (!asksForSensitiveFile(ask)) return request();
          return readsOwnOutput(ask, marker).then((own) => {
            if (!own) return request();
            this.#d.logger.info({ agentId }, 'allowed a read of saved command output');
            return { behavior: 'allow' };
          });
        },
        onStop: protocol === null ? null : (check) => protocol.checkStop(check),
        afterTools: (toolNames) => this.#afterTools(agentId, state, reminder, toolNames),
        localSettings,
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
    const live: Live = { session, marker, reminder };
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
      const { rewinds } = await records.get(agentId);
      state.session = {
        ordinal: row.ordinal,
        index,
        copiedBytes: copiedBytesOf(rewinds, row.ordinal),
      };
    }
    records.setAnchor(agentId, {
      sessionOrdinal: row.ordinal,
      afterEntryId: records.anchor(agentId)?.afterEntryId ?? index.lastEntryId,
    });
    return row.ordinal;
  }

  /** The reminder to hand off that is due now, if any; a failure to tell never holds up the turn. */
  async #afterTools(
    agentId: AgentId,
    state: AgentState,
    reminder: HandoffReminder,
    toolNames: readonly string[],
  ): Promise<string | null> {
    if (state.handoffTurn) return null;
    try {
      const text = await reminder.afterTools(toolNames);
      if (text !== null) this.#d.logger.info({ agentId }, 'reminding the agent to hand off');
      return text;
    } catch (err) {
      this.#d.logger.warn({ err, agentId }, 'checking for a handoff reminder failed');
      return null;
    }
  }

  async #remindBusyAbove(): Promise<number | null> {
    const asked = this.#d.remindBusyAbove?.();
    return asked ?? (await this.#d.repos.settings.get()).remindBusyAboveTokens;
  }

  /** See `openSubtaskKey`; a worker on a machine asks the host, which holds the tasks. */
  #openSubtask(agentId: AgentId): Promise<string | null> {
    return this.#d.openSubtask?.(agentId) ?? openSubtaskKey(this.#d.repos, this.#d.logger, agentId);
  }

  /** A main-thread tool call's request shows right after the call; others after the last entry. */
  #permissionAnchor(ask: PermissionAsk): Partial<MarkAnchor> | undefined {
    if (ask.toolUseId === null || ask.subagentId !== null) return undefined;
    return { afterEntryId: ask.toolUseId as EntryId };
  }

  /**
   * A permission request or `AskUserQuestion` call of a session on a task: shown as before, and
   * also as an ask on the task, whose answer settles it (by the same id). A question's answers,
   * given in the chat or through the ask, go to the model as the tool's answers.
   */
  async #taskPermission(agentId: AgentId, ask: PermissionAsk): Promise<PermissionAnswer> {
    const requestId = randomUUID() as PermissionRequestId;
    const askId = requestId as string as AskId;
    const questions = ask.toolName === 'AskUserQuestion' ? userQuestions(ask.input) : null;
    const content: AskContent = questions === null ? approvalAsk(ask) : questionAsk(questions);
    this.#signal(agentId, { kind: 'ask_opened', askId, ...content });
    const settled: { by: SettledBy } = { by: 'system' };
    const answer = await this.#d.broker.request(agentId, ask, {
      anchor: this.#permissionAnchor(ask),
      requestId,
      ...(questions !== null && {
        answersOf: (given: AskAnswer) => questionAnswers(questions, given),
      }),
      onSettle: (result, by) => {
        settled.by = by;
        // Answered through the ask, the ask holds the answer already.
        if (by === 'ask') return;
        const answers = result.behavior === 'allow' ? answersIn(result.updatedInput) : null;
        this.#signal(agentId, {
          kind: 'ask_settled',
          askId,
          answer:
            questions !== null && answers !== null
              ? answeredAsk(questions, answers)
              : settledAnswer(content.askKind, result),
          by,
        });
      },
    });
    // A bare allow in the permission prompt keeps the prompt's own result.
    if (questions === null || answer.behavior === 'deny' || answer.updatedInput) return answer;
    if (settled.by !== 'ask') return answer;
    // A hub of an earlier release sends no answer with the decision: read the ask's.
    const given = (await this.#d.repos.asks.findById(askId))?.answer ?? null;
    if (!given) {
      return { behavior: 'deny', message: 'The owner closed the question without answering it.' };
    }
    return {
      behavior: 'allow',
      updatedInput: { ...ask.input, answers: questionAnswers(questions, given) },
    };
  }

  #signal(agentId: AgentId, signal: WorkerTaskSignal): void {
    try {
      this.#d.taskSignal?.(agentId, signal);
    } catch (err) {
      this.#d.logger.warn({ err, agentId }, 'telling the host about the task failed');
    }
  }

  /** A turn of a session on a task starts; `prompted`: the loop sent it. */
  #startTaskTurn(agentId: AgentId, state: AgentState, prompted: boolean): void {
    if (!state.protocol) return;
    state.protocol.start(this.#d.clock.now(), prompted);
    this.#signal(agentId, { kind: 'turn_started' });
  }

  /**
   * A turn of a session on a task ended: the host records how. A turn that called `handoff`
   * ends the session; the host starts the next one on the task.
   */
  #endTaskTurn(agentId: AgentId, state: AgentState, end: TurnEnd): void {
    const protocol = state.protocol;
    const summary = protocol?.finish(end);
    if (!protocol || !summary) return;
    if (protocol.calledHandoff && end.error === null && !end.interrupted) {
      state.restartAfterTurn = true;
    }
    this.#signal(agentId, summary);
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
        // The new conversation exists: the chat resumes it from now on.
        if (marker.freshStart !== null) {
          records.clearFreshStart(agentId, marker.freshStart).catch(fail);
          marker.freshStart = null;
        }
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
              state.sentIds.map((id) =>
                this.#d.repos.marks.update(id, { sessionOrdinal: ordinal }),
              ),
            );
          })
          .catch(fail);
        return;
      case 'step':
        if (state.live?.marker === marker) this.#placeTaken(agentId, state);
        return;
      case 'entry': {
        const { entry } = output;
        if (state.live?.marker === marker) this.#placeTaken(agentId, state);
        if (
          state.live?.marker === marker &&
          entry.kind === 'tool_call' &&
          entry.parentToolUseId === null &&
          entry.result
        ) {
          state.live.reminder.noteToolCall(entry.name, entry.result.isError);
        }
        if (state.protocol && state.live?.marker === marker) {
          if (entry.kind === 'tool_call' && entry.parentToolUseId === null && entry.result) {
            state.protocol.noteToolCall(entry.name, entry.result.isError);
          } else if (entry.kind === 'assistant_text') {
            state.protocol.noteText(entry.text);
          }
        }
        // A hook's message: the session file has no line the transcript reader shows for it.
        if (entry.kind === 'notice') records.writeMark(agentId, entry).catch(fail);
        else records.publishEntry(agentId, entry).catch(fail);
        return;
      }
      case 'limit':
        if (state.live?.marker === marker) {
          state.limitHit = { resetsAt: output.resetsAt ?? state.limitHit?.resetsAt ?? null };
          state.protocol?.noteLimit(output.resetsAt);
        }
        return;
      case 'thinking_unavailable':
        this.#thinkingNotice(agentId, state).catch(fail);
        return;
      case 'context':
        if (state.live?.marker === marker) state.live.reminder.noteContext(output.usedTokens);
        return;
      case 'compacted':
        if (state.live?.marker === marker && state.protocol) {
          this.#signal(agentId, { kind: 'compacted', trigger: output.trigger });
        }
        return;
      case 'delta':
        records.delta(agentId, output.entryId, output.kind, output.text);
        return;
      case 'turn_end': {
        // Without a turn of the loop waiting, the session ran this one by itself.
        const sent = state.finishTurn !== null;
        // A busy session goes on with the messages sent mid-turn that it has not taken in.
        const goesOn =
          sent && state.midTurn.size > 0 && state.busy && state.live?.marker === marker;
        if (sent) {
          state.takesMessages = false;
          state.afterResult = goesOn;
          state.landing++;
        }
        if (goesOn) {
          // This turn is over: a timer of it must not cut off the turn that runs what it left.
          state.turns++;
          if (state.stopped?.turn === state.turns - 1) {
            state.stopped = { ...state.stopped, turn: state.turns, followOn: true };
          }
        }
        if (state.live?.marker === marker) this.#placeTaken(agentId, state);
        // Stop's "Interrupted." says it; the CLI's diagnostic for the cut-off turn is noise.
        const result: TurnResultContent = state.interrupted
          ? { ...output.entry, isError: false, error: null }
          : output.entry;
        if (state.live?.marker === marker) {
          const { isError, error } = output.entry;
          this.#endTaskTurn(agentId, state, {
            error: isError && !state.interrupted ? (error ?? 'The turn failed') : null,
            interrupted: state.interrupted,
          });
          if (!sent) this.#noteUnpromptedLimit(state, output.entry);
        }
        void records
          .writeMark(agentId, result)
          .catch(fail)
          .finally(() => {
            if (!sent) this.#unpromptedResult(agentId, output.entry).catch(fail);
            else if (goesOn) this.#holdResult(agentId, state, output.entry).catch(fail);
            else {
              state.landing--;
              this.#finish(agentId, state, { error: null, result: output.entry });
            }
          });
        return;
      }
      case 'answering': {
        // The session runs a message sent mid-turn that the loop's turn did not take in.
        const id = output.uuid as EntryId;
        const sent = state.midTurn.get(id);
        if (state.live?.marker !== marker || !sent) return;
        // Claude Code runs every message still queued when a turn ends as one prompt line,
        // under the last one's uuid: the ones sent before this one that the turn did not take
        // in went in with it.
        const earlier: MidTurnMessage[] = [];
        for (const [otherId, other] of state.midTurn) {
          if (otherId === id) break;
          if (!other.taken) earlier.push(other);
        }
        for (const m of [...earlier, sent]) state.midTurn.delete(m.message.id);
        if (earlier.length > 0 || !sent.taken) {
          // They show after the turn they missed, and what follows them is their answer.
          records
            .takeIn(agentId, () => this.#placeJoined(state, sent, earlier), { anchor: true })
            .catch(fail);
        }
        if (state.afterResult) this.#runUntaken(agentId, state);
        return;
      }
      case 'busy':
        if (state.live?.marker !== marker) return;
        state.busy = output.busy;
        // The session took in or ran every message sent mid-turn.
        if (!output.busy && state.heldResult !== null && state.landing === 0) {
          this.#finish(agentId, state, NO_OUTCOME);
        }
        // During the loop's turns and waits the loop owns the status.
        if (state.phase !== 'idle') return;
        if (output.busy) this.#beginUnprompted(agentId, state);
        else this.#endUnprompted(agentId, state);
        return;
      case 'task':
        if (state.live?.marker !== marker) return;
        if (output.running) {
          state.tasks.set(output.taskId, this.#backgroundTask(output.taskId, output.detail));
        } else if (state.tasks.delete(output.taskId) && state.tasks.size === 0) {
          if (state.phase === 'idle' && !state.unprompted) this.#armIdle(agentId, state);
        }
        this.#writeJobs(agentId, state);
        this.#lookUpTasks(agentId, state);
        return;
      case 'task_progress': {
        if (state.live?.marker !== marker) return;
        const task = state.tasks.get(output.taskId);
        if (!task) return;
        state.tasks.set(output.taskId, { ...task, ...output.progress });
        this.#writeProgress(agentId, state);
        return;
      }
      case 'tasks': {
        if (state.live?.marker !== marker) return;
        const had = state.tasks.size;
        const details = new Map(output.details?.map((d) => [d.taskId, d]));
        state.tasks = new Map(
          output.taskIds.map((id) => [
            id,
            state.tasks.get(id) ?? this.#backgroundTask(id, details.get(id)),
          ]),
        );
        if (had > 0 && state.tasks.size === 0 && state.phase === 'idle' && !state.unprompted) {
          this.#armIdle(agentId, state);
        }
        this.#writeJobs(agentId, state);
        this.#lookUpTasks(agentId, state);
        return;
      }
    }
  }

  /**
   * Fills in tasks the session reported only by id from the transcript, once per id: the call
   * that started a task says what it is.
   */
  #lookUpTasks(agentId: AgentId, state: AgentState): void {
    for (const task of state.tasks.values()) {
      if (task.description !== '' || state.tasksLookedUp.has(task.taskId)) continue;
      state.tasksLookedUp.add(task.taskId);
      this.#lookUpTask(agentId, state, task.taskId).catch((err: unknown) => {
        this.#d.logger.warn({ err, agentId }, 'looking up a background task failed');
      });
    }
  }

  async #lookUpTask(agentId: AgentId, state: AgentState, taskId: string): Promise<void> {
    const calls = await this.#d.transcripts.listRecent(agentId, LOOKUP_ENTRIES, ['tool_call']);
    const found = findBackgroundTask([...calls, ...this.#d.records.liveEntries(agentId)], taskId);
    const task = state.tasks.get(taskId);
    if (!found || task?.description !== '') return;
    state.tasks.set(taskId, {
      ...task,
      kind: found.kind,
      description: found.description,
      toolUseId: task.toolUseId ?? found.toolUseId,
    });
    this.#writeJobs(agentId, state);
  }

  /** Progress changes often; the stored list is written at most once per PROGRESS_WRITE_MS. */
  #writeProgress(agentId: AgentId, state: AgentState): void {
    if (state.progressTimer) return;
    const wait = state.progressWrittenAt + PROGRESS_WRITE_MS - Date.now();
    if (wait <= 0) {
      state.progressWrittenAt = Date.now();
      this.#writeJobs(agentId, state);
      return;
    }
    state.progressTimer = setTimeout(() => {
      state.progressTimer = null;
      state.progressWrittenAt = Date.now();
      this.#writeJobs(agentId, state);
    }, wait);
  }

  /** A task the session reported only by id shows without details. */
  #backgroundTask(taskId: string, detail: TaskDetail | undefined): BackgroundTask {
    return {
      taskId,
      kind: detail?.kind ?? 'other',
      description: detail?.description ?? '',
      startedAt: this.#d.clock.now(),
      toolUseId: detail?.toolUseId ?? null,
      summary: '',
      lastToolName: null,
      toolUses: 0,
      workflow: null,
    };
  }

  /** Records which background tasks run, when that changed. */
  #writeJobs(agentId: AgentId, state: AgentState): void {
    const tasks = [...state.tasks.values()];
    const written = JSON.stringify(tasks);
    if (written === state.jobsWritten) return;
    state.jobsWritten = written;
    this.#d.records
      .updateRuntime(agentId, () => ({ backgroundJobs: tasks.length, backgroundTasks: tasks }))
      .catch((err: unknown) => {
        this.#d.logger.error({ err, agentId }, 'recording background jobs failed');
      });
  }

  #onEnd(agentId: AgentId, state: AgentState, marker: SessionMarker, error: Error | null): void {
    if (state.live?.marker === marker) {
      this.#endTaskTurn(agentId, state, {
        error: error?.message ?? null,
        interrupted: error === null,
      });
      state.live = null;
      this.#d.broker.denyAll(agentId, 'The session ended.');
      state.tasks.clear();
      state.tasksLookedUp.clear();
      if (state.progressTimer) clearTimeout(state.progressTimer);
      state.progressTimer = null;
      this.#writeJobs(agentId, state);
      state.busy = false;
      this.#clearIdle(state);
      this.#requeueUntaken(agentId, state);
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
        this.#finish(agentId, state, { error, result: null });
      });
  }

  /**
   * Ends the loop's turn with its last result; a result it held before that one counts its usage
   * on its own.
   */
  #finish(agentId: AgentId, state: AgentState, outcome: TurnOutcome): void {
    const finish = state.finishTurn;
    const held = state.heldResult;
    state.finishTurn = null;
    state.heldResult = null;
    if (held && outcome.result) this.#countResult(agentId, held);
    finish?.({ ...outcome, result: outcome.result ?? held });
  }

  #countResult(agentId: AgentId, result: TurnResultContent): void {
    this.#unpromptedResult(agentId, result).catch((err: unknown) => {
      this.#d.logger.error({ err, agentId }, 'recording the end of a turn failed');
    });
  }

  /**
   * A result of a loop turn that took messages mid-turn, while the session was busy. The turn
   * ends with it at once when the session file shows it took them all in; otherwise once the
   * session is idle, or with the result of the turn the session runs on what it left.
   */
  async #holdResult(agentId: AgentId, state: AgentState, result: TurnResultContent): Promise<void> {
    try {
      await this.#dropTaken(agentId, state);
    } finally {
      state.landing--;
    }
    if (state.finishTurn === null) {
      // The turn ended already (its session did): the result only counts.
      this.#countResult(agentId, result);
      return;
    }
    if (state.heldResult) this.#countResult(agentId, state.heldResult);
    state.heldResult = result;
    const nothingLeft = state.afterResult && state.midTurn.size === 0;
    if (state.landing === 0 && (!state.busy || nothingLeft)) {
      this.#finish(agentId, state, NO_OUTCOME);
    }
  }

  /**
   * After the loop's turn had its result, the session runs a message sent mid-turn that it had
   * not taken in: a turn of its own, still part of the loop's.
   */
  #runUntaken(agentId: AgentId, state: AgentState): void {
    state.afterResult = false;
    // Stop ended the turn before; the message it left runs.
    state.interrupted = false;
    state.turnHops = 0;
    state.takesMessages = true;
    this.#startTaskTurn(agentId, state, true);
  }

  async #interruptTurn(agentId: AgentId, state: AgentState, reason: string): Promise<void> {
    state.interrupted = true;
    this.#d.broker.denyAll(agentId, reason);
    const live = state.live;
    if (!live) return;
    const turn = state.turns;
    // Closes the session only if the interrupted turn itself is still going: a turn the next
    // message started in the same session must not be cut off.
    const timer = setTimeout(() => {
      if (
        state.live === live &&
        state.turns === turn &&
        (state.phase === 'running' || state.unprompted)
      ) {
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
    // Nobody could take an answer any more.
    this.#d.broker.denyAll(agentId, 'The session ended.');
    state.tasks.clear();
    this.#writeJobs(agentId, state);
    state.busy = false;
    live.session.close();
    this.#endUnprompted(agentId, state);
    this.#requeueUntaken(agentId, state);
  }

  #armIdle(agentId: AgentId, state: AgentState): void {
    this.#clearIdle(state);
    if (!state.live) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = null;
      // Closing the session would kill its work: its own turn and background tasks re-arm this.
      if (state.phase !== 'idle' || state.unprompted || state.tasks.size > 0) return;
      if (this.#d.broker.hasPending(agentId)) {
        this.#armIdle(agentId, state);
        return;
      }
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
