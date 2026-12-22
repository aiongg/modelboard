import { z } from 'zod';
import { sameAccount } from './account-ref.ts';
import { AgentId, EntryId, ItemId, ProjectId, RewindId, TaskId } from './ids.ts';
import type { Account } from './settings.ts';
import { Timestamp } from './timestamps.ts';
import { WorkflowProgress } from './workflow.ts';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const Effort = z.enum(EFFORTS);
export type Effort = z.infer<typeof Effort>;

export const AGENT_STATUSES = [
  'idle',
  'queued',
  'running',
  'awaiting_permission',
  'error',
] as const;
export const AgentStatus = z.enum(AGENT_STATUSES);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** A model alias or full model id as the Agent SDK accepts it, e.g. `sonnet`. */
export const ModelId = z.string().min(1).max(200);
export type ModelId = z.infer<typeof ModelId>;

/** Name of a `claude-account` account; passed to a subprocess as an argument. */
export const AccountName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/);
export type AccountName = z.infer<typeof AccountName>;

/**
 * Which account an agent or setting uses: a login email (it has an '@'), or an account's name on
 * the machine that runs it. Each machine's agent host resolves it to one of its own accounts
 * (`resolveAccountRef`). Names are what releases before emails stored and their workers send.
 */
export const AccountRef = z
  .string()
  .min(1)
  .max(254)
  .regex(/^(?:[A-Za-z0-9._-]{1,64}|[^\s@]+@[^\s@]+)$/);
export type AccountRef = z.infer<typeof AccountRef>;

export const AGENT_TITLE_MAX = 200;
export const AgentTitle = z.string().trim().min(1).max(AGENT_TITLE_MAX);
export const DEFAULT_AGENT_TITLE = 'New agent';
/** A task started from a message, until its chat's generated title replaces it. */
export const DEFAULT_TASK_TITLE = 'New task';
/**
 * Titles a chat's generated title replaces on its task: `DEFAULT_TASK_TITLE`, and the agent's
 * default that "Make a task" copied from a chat not yet titled.
 */
export const DEFAULT_TASK_TITLES: readonly string[] = [DEFAULT_TASK_TITLE, DEFAULT_AGENT_TITLE];

export const PICKUP_SUFFIX = ' (cont.)';

const PART = / \(part (\d+)\)$/;

/** "Fix the stall (part 2)" for the chat after "Fix the stall", "… (part 3)" after that. */
export const partTitle = (title: string): string => {
  const match = PART.exec(title);
  const n = match ? Number(match[1]) + 1 : 2;
  const base = match ? title.slice(0, match.index) : title;
  const suffix = ` (part ${String(n)})`;
  return base.slice(0, AGENT_TITLE_MAX - suffix.length).trimEnd() + suffix;
};

/**
 * Title of the chat that picks up from `from`: a task's next part (`partTitle`), as after a
 * handoff, else the title with ` (cont.)`. An untitled chat stays untitled.
 */
export const pickupTitle = (from: { title: string; taskId: string | null }): string => {
  const { title } = from;
  if (title === DEFAULT_AGENT_TITLE) return title;
  if (from.taskId !== null) return partTitle(title);
  if (title.endsWith(PICKUP_SUFFIX)) return title;
  return title.slice(0, AGENT_TITLE_MAX - PICKUP_SUFFIX.length).trimEnd() + PICKUP_SUFFIX;
};

const FORK_SUFFIX = ' (fork)';

/** A fork's title: the original's with ` (fork)`, cut to fit. */
export const forkTitle = (title: string): string =>
  title.slice(0, AGENT_TITLE_MAX - FORK_SUFFIX.length).trimEnd() + FORK_SUFFIX;

const TokenCount = z.number().int().min(0);

export const TokenUsage = z.object({
  inputTokens: TokenCount,
  outputTokens: TokenCount,
  cacheReadTokens: TokenCount,
  cacheWriteTokens: TokenCount,
});
export type TokenUsage = z.infer<typeof TokenUsage>;

export const AgentUsage = TokenUsage.extend({ costUsd: z.number().min(0) });
export type AgentUsage = z.infer<typeof AgentUsage>;

export const EMPTY_USAGE: AgentUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};

export const AgentContext = z.object({ usedTokens: TokenCount, maxTokens: TokenCount });
export type AgentContext = z.infer<typeof AgentContext>;

/**
 * The agent's last handoff turn: a turn asking for a handoff, started by the agent host
 * (automatic) or by the user (`manual`).
 */
export const AgentHandoff = z.object({
  /** The handoff turn's `turnStartedAt`. */
  turnStartedAt: Timestamp,
  /** The agent's `lastActivityAt` before the handoff turn: when the turn it hands off ended. */
  afterActivityAt: Timestamp.nullable(),
  /** Defaults to false because workers on an earlier release send handoffs without it. */
  manual: z.boolean().default(false),
});
export type AgentHandoff = z.infer<typeof AgentHandoff>;

/**
 * The owner moved the chat's task to another account while its context was large. Its next turn
 * starts a new conversation on its account with a summary of this chat (`restoreContext`) rather
 * than resume the large one, which the new account would read uncached. Written by the API at the
 * switch; the worker clears it once the new conversation exists.
 */
export const AgentFreshStart = z.object({
  /** The account the chat's conversation ran on; a handoff turn resumes it there. */
  from: AccountRef.nullable(),
  /**
   * The switch's main chat (the root task's newest open chat): while idle it gets one handoff
   * turn on `from`, and its next session starts on the chat's account. When that turn cannot run
   * or fails, the chat starts fresh like the others.
   */
  handOff: z.boolean(),
});
export type AgentFreshStart = z.infer<typeof AgentFreshStart>;

/**
 * The chat a new chat picks up from, until its first message goes: the chat waits for the user
 * to continue, and that message carries the old chat's context.
 */
export const AgentPendingPickup = z.object({
  agentId: AgentId,
  /** The old chat's window at pickup; null when it had none. */
  itemId: ItemId.nullable(),
  title: z.string(),
  /**
   * The note a fork's first message carries (`Agent.forkedFrom`): the chat does not wait for a
   * Continue. Defaults to false because workers on an earlier release send agents without it.
   */
  fork: z.boolean().default(false),
});
export type AgentPendingPickup = z.infer<typeof AgentPendingPickup>;

/**
 * The chat and message a fork was made from: it holds that chat's conversation up to just
 * before the message.
 */
export const AgentForkedFrom = z.object({
  agentId: AgentId,
  /** The owner's message the fork was made before. */
  entryId: EntryId,
  /** The original chat's title at the fork. */
  title: z.string(),
  /** When that message was sent. */
  at: Timestamp,
});
export type AgentForkedFrom = z.infer<typeof AgentForkedFrom>;

/**
 * A rewind of the chat to one of the owner's messages: that message and everything after it left
 * the conversation. Entries from `fromSeq` up to session band `untilOrdinal` are not shown, nor
 * the first `copiedBytes` of that band's file, which repeat the conversation kept.
 */
export const AgentRewind = z.object({
  id: RewindId,
  /** The owner's message rewound to. */
  entryId: EntryId,
  /** The first transcript position dropped: that message's line. */
  fromSeq: z.number().int().nonnegative(),
  /** The session band the conversation continues in. */
  untilOrdinal: z.number().int().positive(),
  /** Bytes at the start of band `untilOrdinal`'s file copied from the conversation kept. */
  copiedBytes: z.number().int().nonnegative(),
  at: Timestamp,
});
export type AgentRewind = z.infer<typeof AgentRewind>;

/** What a session does on its task, e.g. `implementer` or `reviewer`. */
export const SessionRole = z.string().trim().min(1).max(64);

export const BACKGROUND_TASK_KINDS = ['agent', 'shell', 'monitor', 'other'] as const;
export const BackgroundTaskKind = z.enum(BACKGROUND_TASK_KINDS);
export type BackgroundTaskKind = z.infer<typeof BackgroundTaskKind>;

/**
 * A background task of the agent's live session: a sub-agent, shell command or monitor.
 * `description` is empty when the session reported only the task's id.
 */
export const BackgroundTask = z.object({
  taskId: z.string().min(1),
  kind: BackgroundTaskKind.catch('other'),
  description: z.string(),
  startedAt: Timestamp,
  /** The tool call that started it, when known: its step in the transcript. */
  toolUseId: z.string().min(1).nullable().default(null),
  /** A one-line status the session reports for a sub-agent; empty before it sends one. */
  summary: z.string().default(''),
  /** The sub-agent's latest tool, e.g. `Bash`. Workers of earlier releases send none. */
  lastToolName: z.string().min(1).nullable().default(null),
  /** Tool calls the sub-agent has made so far. */
  toolUses: z.number().int().min(0).default(0),
  /** A workflow's agents; null for other tasks, and from workers of earlier releases. */
  workflow: WorkflowProgress.nullable().default(null),
});
export type BackgroundTask = z.infer<typeof BackgroundTask>;

export const Agent = z.object({
  id: AgentId,
  projectId: ProjectId,
  /**
   * The task this agent is a session of; null for a chat. Defaults to null because workers on
   * an earlier release send agents without it.
   */
  taskId: TaskId.nullable().default(null),
  /** Defaults to null because workers on an earlier release send agents without it. */
  role: SessionRole.nullable().default(null),
  title: AgentTitle,
  model: ModelId,
  effort: Effort,
  /** Null: no account override, the agent uses the default Claude config directory. */
  account: AccountRef.nullable(),
  parentAgentId: AgentId.nullable(),
  claudeSessionId: z.string().min(1).nullable(),
  status: AgentStatus,
  /**
   * When the current or last turn started: set as the status enters a turn, kept after it.
   * Defaults to null because workers on an earlier release send agents without it.
   */
  turnStartedAt: Timestamp.nullable().default(null),
  /**
   * Background jobs of the agent's live session still running (shell commands, sub-agents,
   * monitors). An idle agent with some is working. Defaults to 0 because workers on an earlier
   * release send agents without it.
   */
  backgroundJobs: z.number().int().nonnegative().default(0),
  /**
   * The background jobs with what is known of each, oldest first. It may hold fewer than
   * `backgroundJobs` (jobs it lacks show without details), and means nothing while that is 0.
   * Defaults to empty because workers on an earlier release send agents without it.
   */
  backgroundTasks: z.array(BackgroundTask).default([]),
  /**
   * Permission requests and questions of the agent's live session that wait on the owner. A
   * background sub-agent's keep waiting while the main thread's turns start and end, so `status`
   * alone does not tell: see `waitsOnOwner`. Defaults to 0 because workers on an earlier release
   * send agents without it.
   */
  waitingPrompts: z.number().int().nonnegative().default(0),
  lastActivityAt: Timestamp.nullable(),
  usage: AgentUsage,
  context: AgentContext.nullable(),
  /** Defaults to null because workers on an earlier release send agents without it. */
  handoff: AgentHandoff.nullable().default(null),
  /** Defaults to null because workers on an earlier release send agents without it. */
  freshStart: AgentFreshStart.nullable().default(null),
  /** Defaults to null because workers on an earlier release send agents without it. */
  pendingPickup: AgentPendingPickup.nullable().default(null),
  /** Defaults to null because workers on an earlier release send agents without it. */
  forkedFrom: AgentForkedFrom.nullable().default(null),
  /**
   * The chat's rewinds, oldest first. Defaults to empty because workers on an earlier release
   * send agents without it.
   */
  rewinds: z.array(AgentRewind).default([]),
  /**
   * When the owner closed this chat: it leaves the lists, peers and automatic handoffs until a
   * message reopens it. Defaults to null because workers on an earlier release send agents
   * without it.
   */
  closedAt: Timestamp.nullable().default(null),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Agent = z.infer<typeof Agent>;

/** The agent fields the browser may change; the agent host owns the rest. */
export const AgentConfigFields = z.object({
  title: AgentTitle,
  model: ModelId,
  effort: Effort,
  account: AccountRef.nullable(),
});
export type AgentConfigFields = z.infer<typeof AgentConfigFields>;

/** The agent fields only the agent host writes. */
export type AgentRuntimeFields = Pick<
  Agent,
  | 'claudeSessionId'
  | 'status'
  | 'turnStartedAt'
  | 'backgroundJobs'
  | 'backgroundTasks'
  | 'waitingPrompts'
  | 'lastActivityAt'
  | 'usage'
  | 'context'
  | 'handoff'
>;

/**
 * The agent is between turns but its background jobs still run, so it is working. Agents from
 * earlier releases may lack the count.
 */
export const worksInBackground = (
  agent: Pick<Agent, 'status'> & { readonly backgroundJobs?: number },
): boolean => agent.status === 'idle' && (agent.backgroundJobs ?? 0) > 0;

/**
 * A permission request or question of the agent waits on the owner, whatever its main thread
 * does. Workers on earlier releases report it by status only.
 */
export const waitsOnOwner = (
  agent: Pick<Agent, 'status'> & { readonly waitingPrompts?: number },
): boolean => agent.status === 'awaiting_permission' || (agent.waitingPrompts ?? 0) > 0;

/** The agent's current or last turn is a handoff: no other turn started since. */
export const isHandoffTurn = (agent: Pick<Agent, 'handoff' | 'turnStartedAt'>): boolean =>
  agent.handoff !== null && agent.handoff.turnStartedAt === agent.turnStartedAt;

/**
 * The agent's last turn is its handoff and it succeeded: a failed or interrupted one keeps the
 * `lastActivityAt` of the turn before it.
 */
export const handoffWritten = (
  agent: Pick<Agent, 'handoff' | 'turnStartedAt' | 'lastActivityAt'>,
): boolean =>
  isHandoffTurn(agent) &&
  agent.lastActivityAt !== null &&
  agent.handoff !== null &&
  agent.lastActivityAt >= agent.handoff.turnStartedAt;

/** What switching a task's chats to another account does to one chat. */
export type AccountSwitchMove =
  /** Its account changes; it resumes the same conversation from its next idle point. */
  | 'switch'
  /** Its context is over the threshold: its account changes and its next turn starts fresh. */
  | 'fresh'
  /** As `fresh`, and it is the switch's main chat: it hands off first (`AgentFreshStart`). */
  | 'hand_off'
  /** It is on the account already. */
  | 'already'
  /** Its project is on another machine, which has other accounts. */
  | 'other_machine';

/**
 * The move for an open chat; `sameMachine`: its project is on the task's machine; `main`: it is
 * the root task's newest open chat; `accounts`: that machine's accounts, to tell a name and an
 * email of one login apart from another login (`sameAccount`). A chat moved back to the account
 * its conversation ran on resumes it.
 */
export const accountSwitchMove = (
  agent: Pick<Agent, 'account' | 'freshStart' | 'context'>,
  target: AccountRef | null,
  handoffAboveTokens: number,
  sameMachine: boolean,
  main: boolean,
  accounts: readonly Pick<Account, 'name' | 'identity'>[],
): AccountSwitchMove => {
  if (!sameMachine) return 'other_machine';
  if (sameAccount(accounts, agent.account, target)) return 'already';
  const home = agent.freshStart === null ? agent.account : agent.freshStart.from;
  if (sameAccount(accounts, target, home)) return 'switch';
  if ((agent.context?.usedTokens ?? 0) <= handoffAboveTokens) return 'switch';
  return main ? 'hand_off' : 'fresh';
};
