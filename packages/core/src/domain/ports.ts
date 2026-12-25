import type {
  ActiveAgent,
  AccountLogin,
  AgentContext,
  InternalMessageInput,
  MessageId,
  ModelId,
  Account,
  AccountQuota,
  Agent,
  AgentConfigFields,
  AgentEntry,
  AgentEntryKind,
  AgentFreshStart,
  AgentId,
  AgentRewind,
  AgentRuntimeFields,
  AgentStatus,
  SearchHit,
  Ask,
  AskId,
  Board,
  BoardEvent,
  BoardId,
  BoardItem,
  BoardSlot,
  BoardSlotRef,
  FolderState,
  DiffFile,
  DiffSide,
  GitBranch,
  ChatActivity,
  GithubDetailResponse,
  GithubItemsResponse,
  DirEntry,
  EntryId,
  FileEntry,
  FileStat,
  ItemId,
  ItemKind,
  McpServer,
  McpServerStatus,
  MachineId,
  PickupSnapshot,
  SecretMeta,
  Settings,
  Task,
  TaskDependency,
  TaskEvent,
  TaskEventId,
  TaskEventType,
  TaskId,
  Timestamp,
  Project,
  ProjectEvent,
  ProjectId,
} from '@modelboard/shared';
import type { StoredCatchup } from './catchup.ts';
import type { HandoffGuardRow, HeldMessage } from './handoff-guard.ts';
import type { SnapshotRow, SnapshotTableName } from './machine-snapshot.ts';

export interface ProjectRepository {
  /** Newest lastOpenedAt first. */
  list(): Promise<Project[]>;
  findById(id: ProjectId): Promise<Project | undefined>;
  /** The project of the folder at `path` on `machineId` (null: this computer). */
  findByPath(machineId: MachineId | null, path: string): Promise<Project | undefined>;
  insert(project: Project): Promise<void>;
  update(project: Project): Promise<void>;
  /**
   * Stores the normalized git remotes of a machine's project, which `update` leaves alone: they
   * are read on the machine and kept here, so listings never wait on its link.
   */
  setRemotes(id: ProjectId, remotes: readonly string[]): Promise<void>;
  /** Highest tabIndex among open projects, or null when none is open. */
  maxTabIndex(): Promise<number | null>;
  /** Projects written without a key or colour (by a release before tasks). */
  listMissingKeys(): Promise<{ id: ProjectId; path: string }[]>;
  /**
   * The next task number for the project's tasks, from its numbering project's counter when it
   * has one; counted up so it is never given out again.
   */
  takeTaskNumber(id: ProjectId): Promise<number | undefined>;
  /**
   * The next sub-task `number`, from `SUBTASK_NUMBER_BASE` up, from the numbering project's counter
   * as for `takeTaskNumber`; undefined when no project.
   */
  takeSubtaskNumber(id: ProjectId): Promise<number | undefined>;
}

export interface BoardRepository {
  findById(id: BoardId): Promise<Board | undefined>;
  findByProject(projectId: ProjectId): Promise<Board | undefined>;
  insert(board: Board): Promise<void>;
}

export interface LocatedItem {
  item: BoardItem;
  projectId: ProjectId;
}

export interface BoardItemRepository {
  /**
   * Items on the project's canvas, back to front (z, then createdAt). Tasks' cards only when
   * `withCards`.
   */
  listByProject(projectId: ProjectId, withCards?: boolean): Promise<BoardItem[]>;
  /** The tasks' cards, oldest first; only those of `kinds` when given. */
  listByTasks(taskIds: readonly TaskId[], kinds?: readonly ItemKind[]): Promise<BoardItem[]>;
  findById(id: ItemId): Promise<LocatedItem | undefined>;
  /** Highest z on the board, or null when it is empty. */
  maxZ(boardId: BoardId): Promise<number | null>;
  insert(item: BoardItem): Promise<void>;
  update(item: BoardItem): Promise<void>;
  /** Sets the items' creation times (a merge orders moved notes after the target's brief). */
  setCreatedAt(createdAt: ReadonlyMap<ItemId, Timestamp>): Promise<void>;
  /** Moves every card of task `from` to task `to` (a merge). */
  moveToTask(from: TaskId, to: TaskId, updatedAt: Timestamp): Promise<void>;
  /** Succeeds when the item does not exist. */
  delete(id: ItemId): Promise<void>;
}

export interface HandoffDue {
  readonly endedBefore: Timestamp;
  readonly endedAfter: Timestamp;
  readonly minContextTokens: number;
}

export interface AgentRepository {
  /** Oldest first. */
  listByProject(projectId: ProjectId): Promise<Agent[]>;
  findById(id: AgentId): Promise<Agent | undefined>;
  /** The tasks' sessions, oldest first. */
  listByTasks(taskIds: readonly TaskId[]): Promise<Agent[]>;
  /** Open chats (no task, not closed) in every project, newest activity first, at most `limit`. */
  listChats(limit: number): Promise<Agent[]>;
  /**
   * In every project: of the newest `chatLimit` chats (as `listChats` orders them), those in a
   * turn or that have finished one; and every agent not in a closed chat waiting for a
   * permission decision.
   */
  listActivity(chatLimit: number): Promise<ChatActivity[]>;
  /**
   * Open chats and open tasks' sessions that are among `live`, in a turn, waiting on the owner,
   * have background jobs, or were last active after `activeAfter`.
   */
  listActive(live: readonly AgentId[], activeAfter: Timestamp): Promise<ActiveAgent[]>;
  /** Agents in any project whose status is one of `statuses`. */
  listByStatus(statuses: readonly AgentStatus[]): Promise<Agent[]>;
  /** Agents whose `account` or `freshStart.from` is one of `refs`, oldest first. */
  listByAccounts(refs: readonly string[]): Promise<Agent[]>;
  /** The machine (null: the hub) of each given agent's project; agents that do not exist are absent. */
  machineOf(ids: readonly AgentId[]): Promise<Map<AgentId, MachineId | null>>;
  /** Agents whose stored count says background jobs still run. */
  listInBackground(): Promise<Agent[]>;
  /** Agents with prompts that wait on the owner, whatever their status. */
  listWithWaitingPrompts(): Promise<Agent[]>;
  /**
   * Idle open chats, those of open tasks included, whose last turn ended in
   * (`endedAfter`, `endedBefore`], with at least `minContextTokens` of context, and whose last
   * turn was not a handoff.
   */
  listHandoffDue(due: HandoffDue): Promise<Agent[]>;
  /** `pendingPickup`: the pickup the new agent waits on (`Agent.pendingPickup` is its summary). */
  insert(agent: Agent, pendingPickup?: PickupSnapshot | null): Promise<void>;
  /** The pickup the agent waits on, with the old chat's context as at pickup. */
  findPendingPickup(id: AgentId): Promise<PickupSnapshot | null>;
  /** Written by the api only: at pickup, and when the first message takes it. */
  setPendingPickup(id: AgentId, pickup: PickupSnapshot | null, updatedAt: Timestamp): Promise<void>;
  /** Writes only the browser-owned fields; the api is their one writer. */
  updateConfig(id: AgentId, fields: AgentConfigFields, updatedAt: Timestamp): Promise<void>;
  /** Writes only the host-owned fields; the agent host is their one writer. */
  updateRuntime(id: AgentId, fields: AgentRuntimeFields, updatedAt: Timestamp): Promise<void>;
  /**
   * Writes only the context size, which the agent's worker may write at the same time with the
   * other runtime fields.
   */
  updateContext(id: AgentId, context: AgentContext): Promise<void>;
  /** The context window last seen for a model; undefined when no agent has recorded one. */
  contextWindowOf(model: ModelId): Promise<number | undefined>;
  /** Appends a rewind to `Agent.rewinds` unless one with its id is there. Host only. */
  addRewind(id: AgentId, rewind: AgentRewind, updatedAt: Timestamp): Promise<void>;
  /**
   * Titles an agent that still has the default title and returns it; otherwise writes nothing.
   * The one browser-owned field the host writes too: conditional, so a rename always wins.
   */
  setTitleIfDefault(id: AgentId, title: string, updatedAt: Timestamp): Promise<Agent | undefined>;
  /**
   * Closes (a time) or reopens (null) a chat. The api closes and reopens chats; task use cases
   * close a task chat that hands off and reopen a closed one a message to the task is for.
   */
  setClosed(id: AgentId, closedAt: Timestamp | null, updatedAt: Timestamp): Promise<void>;
  /**
   * Sets `Agent.freshStart`: the API writes it at an account switch, the chat's worker clears it
   * once its new conversation exists. Never part of the runtime fields, so a worker on an earlier
   * release cannot overwrite it.
   */
  setFreshStart(
    id: AgentId,
    freshStart: AgentFreshStart | null,
    updatedAt: Timestamp,
  ): Promise<void>;
  /**
   * Idle open sessions of open tasks whose `freshStart` asks for a handoff, with no background
   * job, a conversation, and a last turn that was not a handoff; longest idle first.
   */
  listFreshHandoffDue(): Promise<Agent[]>;
  /** Makes a chat a session of `taskId`; written only by task use cases. */
  setTask(id: AgentId, taskId: TaskId, role: string | null, updatedAt: Timestamp): Promise<void>;
  /** Moves every session of task `from` to task `to` (a merge); written only by task use cases. */
  moveToTask(from: TaskId, to: TaskId, updatedAt: Timestamp): Promise<void>;
}

export const MARK_KINDS = ['user_message', 'permission_request', 'turn_result', 'notice'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

/** A chat entry the session files lack, anchored after the entry it follows. */
export interface AgentMark {
  /** The entry id. */
  id: EntryId;
  agentId: AgentId;
  /** Write order, from 1. */
  seq: number;
  kind: MarkKind;
  sessionOrdinal: number | null;
  afterEntryId: EntryId | null;
  /** user_message: the session-file line and block carrying the text. */
  claudeUuid: string | null;
  blockIndex: number | null;
  /** The kind-specific fields (user_message text is kept only until the file confirms it). */
  data: Record<string, unknown>;
  createdAt: Timestamp;
}

export type AgentMarkDraft = Omit<AgentMark, 'seq'>;

export interface AgentMarkRepository {
  /** Stores the mark with the agent's next seq. */
  insert(mark: AgentMarkDraft): Promise<AgentMark>;
  /**
   * Stores a mark copied from the machine that wrote it, by id, with its seq. Another mark of the
   * agent holding that seq is deleted and reported to the logger.
   */
  putReplica(mark: AgentMark): Promise<void>;
  /** Replaces the given fields; undefined fields stay. Returns the mark, or undefined if absent. */
  update(
    id: EntryId,
    patch: Partial<Pick<AgentMark, 'sessionOrdinal' | 'afterEntryId' | 'data'>>,
  ): Promise<AgentMark | undefined>;
  findById(id: EntryId): Promise<AgentMark | undefined>;
  /** Oldest (lowest seq) first. */
  listByAgent(agentId: AgentId): Promise<AgentMark[]>;
  /** One query for all agents, ordered by agent then seq. */
  listByAgents(agentIds: readonly AgentId[]): Promise<Map<AgentId, AgentMark[]>>;
  /** Records the session-file line and block that carry a user message. */
  setClaudeRef(id: EntryId, claudeUuid: string, blockIndex: number): Promise<void>;
}

export interface AgentSession {
  agentId: AgentId;
  /** 1-based, in the order the agent's sessions began. */
  ordinal: number;
  claudeSessionId: string;
  configDir: string | null;
  createdAt: Timestamp;
}

export interface AgentSessionRepository {
  /** Returns the agent's session with this id; a new one gets the next ordinal. */
  upsert(
    agentId: AgentId,
    claudeSessionId: string,
    createdAt: Timestamp,
    configDir?: string | null,
  ): Promise<AgentSession>;
  /**
   * Stores a session copied from the machine that wrote it, by agent and ordinal. Another ordinal
   * of the agent holding that session id is deleted and reported to the logger.
   */
  putReplica(session: AgentSession): Promise<void>;
  /** Ordered by ordinal. */
  listByAgent(agentId: AgentId): Promise<AgentSession[]>;
  setConfigDir(agentId: AgentId, ordinal: number, configDir: string): Promise<void>;
}

/** Chat content rows from before transcripts moved to session files, until pruned. */
export interface LegacyEntryRepository {
  /** Oldest (lowest seq) first. */
  listByAgent(agentId: AgentId): Promise<AgentEntry[]>;
  deleteByIds(ids: readonly EntryId[]): Promise<void>;
  /** Agents that still have rows. */
  agentIdsWithEntries(): Promise<AgentId[]>;
}

export interface SettingsRepository {
  /** Stored settings, with defaults for anything never set. */
  get(): Promise<Settings>;
  save(settings: Settings): Promise<void>;
  /** Whether the one-time job `name` has run on this database. */
  jobDone(name: string): Promise<boolean>;
  /** Records that the one-time job `name` has run. */
  markJobDone(name: string, at: Timestamp): Promise<void>;
}

/** A stored model-written summary of one issue or PR. `repo` is lowercase. */
export interface StoredGithubSummary {
  repo: string;
  number: number;
  /** What the item looked like when the summary was written; see `githubContentKey`. */
  contentKey: string;
  text: string;
  model: string;
  createdAt: Timestamp;
}

export interface GithubSummaryRepository {
  /** The stored summaries of `numbers` in `repo` (lowercase), in no particular order. */
  list(repo: string, numbers: readonly number[]): Promise<StoredGithubSummary[]>;
  /** Stores the item's summary, replacing the one it had. */
  save(summary: StoredGithubSummary): Promise<void>;
}

export interface StoredPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: Timestamp;
}

/** The server's VAPID key pair, base64url: the raw public point and the private scalar. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** A secret as stored: its metadata and `value`, the cipher's envelope. */
export interface StoredSecret extends SecretMeta {
  value: string;
}

export interface SecretRepository {
  /** Metadata only: the listing never reads `value`. */
  list(): Promise<SecretMeta[]>;
  findById(id: string): Promise<StoredSecret | undefined>;
  findByScopeName(projectId: ProjectId | null, name: string): Promise<StoredSecret | undefined>;
  /** Inserts, or updates the row with the same id. A name taken by another id in the scope throws. */
  upsert(secret: StoredSecret): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Seals a secret's value; the AAD ties the envelope to the row it is stored in. */
export interface SecretCipher {
  readonly keyId: string;
  encrypt(plaintext: string, aad: string): string;
  decrypt(envelope: string, aad: string): string;
}

export interface McpServerRepository {
  list(): Promise<McpServer[]>;
  findById(id: string): Promise<McpServer | undefined>;
  /** Inserts, or updates the row with the same id. A name taken by another id in the scope throws. */
  upsert(server: McpServer): Promise<void>;
  remove(id: string): Promise<void>;
}

/** One row per server, deleted with the server. */
export interface McpServerStatusRepository {
  list(): Promise<McpServerStatus[]>;
  find(serverId: string): Promise<McpServerStatus | undefined>;
  /** Inserts, or replaces the row of the same server. */
  set(status: McpServerStatus): Promise<void>;
}

export interface PushRepository {
  list(): Promise<StoredPushSubscription[]>;
  /** Stores the subscription, replacing the one with the same endpoint. */
  save(subscription: StoredPushSubscription): Promise<void>;
  remove(endpoint: string): Promise<void>;
  findByEndpoint(endpoint: string): Promise<StoredPushSubscription | undefined>;
  getVapid(): Promise<VapidKeys | undefined>;
  /** Stores the keys unless some exist; returns the ones stored either way. */
  saveVapidIfAbsent(keys: VapidKeys): Promise<VapidKeys>;
}

export interface TaskRepository {
  findById(id: TaskId): Promise<Task | undefined>;
  findByIds(ids: readonly TaskId[]): Promise<Task[]>;
  /** By parent, then rank; leaves out rows this release cannot read. */
  listByProject(projectId: ProjectId, lifecycle: 'open' | 'closed' | 'all'): Promise<Task[]>;
  /** Open tasks of every project, by project, parent, then rank. */
  listOpen(): Promise<Task[]>;
  /** Closed tasks of every project, newest closure first, at most `limit`. */
  listClosed(limit: number): Promise<Task[]>;
  /** Open tasks, of any project, that are stalled and changed at or after `since`. */
  listStalledSince(since: Timestamp): Promise<Task[]>;
  /** The tasks' direct sub-tasks, by rank. */
  listChildren(parentIds: readonly TaskId[]): Promise<Task[]>;
  /** The tasks that sessions of the tasks given created (their requester). */
  listRequestedBy(requesterIds: readonly TaskId[]): Promise<Task[]>;
  /** Every task below `id`, at any depth. */
  descendantIds(id: TaskId): Promise<TaskId[]>;
  /** The tasks above `id`, nearest first. */
  ancestorIds(id: TaskId): Promise<TaskId[]>;
  /** Highest rank among the project's tasks under `parentId` (null: top level). */
  maxRank(projectId: ProjectId, parentId: TaskId | null): Promise<number | null>;
  /** The task's next sub-task number, from 1, never reused; undefined when no task. */
  takeChildNumber(id: TaskId): Promise<number | undefined>;
  /**
   * Tasks whose key is `<projectKey>-<path>` (the key of their numbering project, else their
   * own), then tasks in any project with that key among their aliases.
   */
  findByKey(projectKey: string, path: string): Promise<Task[]>;
  insert(task: Task): Promise<void>;
  update(task: Task): Promise<void>;
  /** Sets the title only while it is the default, so a rename always wins; the task if changed. */
  setTitleIfDefault(id: TaskId, title: string, updatedAt: Timestamp): Promise<Task | undefined>;
}

export interface TaskDependencyRepository {
  /** The dependencies of the tasks given (edges out of them). */
  listByTasks(taskIds: readonly TaskId[]): Promise<TaskDependency[]>;
  /** The dependencies on the tasks given (edges into them). */
  listDependents(taskIds: readonly TaskId[]): Promise<TaskDependency[]>;
  /** Replaces the task's dependencies with `dependencies`. */
  replace(taskId: TaskId, dependencies: readonly TaskDependency[]): Promise<void>;
}

export interface AskRepository {
  findById(id: AskId): Promise<Ask | undefined>;
  /** The tasks' asks, oldest first; only unanswered ones when `openOnly`. */
  listByTasks(taskIds: readonly TaskId[], openOnly: boolean): Promise<Ask[]>;
  insert(ask: Ask): Promise<void>;
  update(ask: Ask): Promise<void>;
  /** Moves every ask of task `from` to task `to` (a merge). */
  moveToTask(from: TaskId, to: TaskId, updatedAt: Timestamp): Promise<void>;
}

export interface HandoffFilter {
  /** Null: every task. */
  taskId: TaskId | null;
  before?: Timestamp | undefined;
  words?: readonly string[] | undefined;
}

export interface TaskEventRepository {
  insert(event: TaskEvent): Promise<void>;
  /** Undefined also for a line of a type a later release added. */
  findById(id: TaskEventId): Promise<TaskEvent | undefined>;
  /** The task's latest `limit` events, oldest first. */
  listByTask(taskId: TaskId, limit: number): Promise<TaskEvent[]>;
  /** Events of the types given, of any task, at or after `since`, oldest first. */
  listSince(types: readonly TaskEventType[], since: Timestamp): Promise<TaskEvent[]>;
  /**
   * The latest `limit` lines that carry a handoff, newest first: of one task or of any, before
   * `before`, and with every one of `words` somewhere in the stored line, in any case.
   */
  listHandoffs(filter: HandoffFilter, limit: number): Promise<TaskEvent[]>;
  countHandoffs(taskId: TaskId): Promise<number>;
  /** Moves task `from`'s journal to task `to` (a merge). */
  moveToTask(from: TaskId, to: TaskId): Promise<void>;
}

export interface TaskCatchupRepository {
  find(taskId: TaskId): Promise<StoredCatchup | undefined>;
  /** The catch-ups that exist among `taskIds`, in one query. */
  findMany(taskIds: readonly TaskId[]): Promise<StoredCatchup[]>;
  /** Stores the whole row, replacing the one the task had. */
  save(catchup: StoredCatchup): Promise<void>;
  /** Ends every refresh in progress: the host calls it at start, when none can still run. */
  clearRefreshes(): Promise<void>;
}

/** Written by the hub's host only. */
export interface HandoffGuardRepository {
  find(agentId: AgentId): Promise<HandoffGuardRow | undefined>;
  /** The agents whose guard has something to follow up, or messages held. */
  listUnsettled(): Promise<AgentId[]>;
  save(row: HandoffGuardRow): Promise<void>;
  remove(agentId: AgentId): Promise<void>;
  /** Keeps a message for the chat that continues the agent's, after those held; once per id. */
  hold(message: HeldMessage, at: Timestamp): Promise<void>;
  /** The same for messages that go, in order, ahead of those held; again moves them there. */
  holdFirst(
    agentId: AgentId,
    inputs: readonly InternalMessageInput[],
    at: Timestamp,
  ): Promise<void>;
  /** In the order they came. */
  listHeld(agentId: AgentId): Promise<InternalMessageInput[]>;
  release(messageId: MessageId): Promise<void>;
  /** Moves what is held for one agent behind what is held for another. */
  moveHeld(from: AgentId, to: AgentId): Promise<void>;
}

export interface ProjectFolderRepository {
  /** Every folder, deleted ones included, and every entry. */
  load(): Promise<FolderState>;
  /** Makes the stored folders and entries exactly `next`. */
  save(next: FolderState): Promise<void>;
}

export interface BoardSlotRepository {
  /** Filled slots by index. */
  list(): Promise<BoardSlot[]>;
  /** Makes the board hold exactly `slots`, besides the reserved slots. */
  replaceAll(slots: readonly BoardSlot[]): Promise<void>;
  /** Slots holding what this release cannot read; they stay as they are. */
  reservedIndexes(): Promise<Set<number>>;
  /** Empties the slots holding any of `refs`; returns how many it emptied. */
  remove(refs: readonly BoardSlotRef[]): Promise<number>;
  /** Makes the slots that point at `machineId`'s rows point at this instance's. */
  clearMachine(machineId: string): Promise<void>;
}

/** Whole rows of the tables a machine hands to the hub (`SNAPSHOT_TABLES`), by their columns. */
export interface SnapshotRepository {
  /** Every row of `table`, ordered by key. */
  rows(table: SnapshotTableName): Promise<SnapshotRow[]>;
  /** How many rows `table` has. */
  count(table: SnapshotTableName): Promise<number>;
  /** The last seq the outbox gave out, also after its rows were acked and deleted. */
  outboxSeq(): Promise<number>;
  /** How many migrations ran. */
  schemaVersion(): Promise<number>;
  /** The stored rows with the keys of `rows`. */
  existing(table: SnapshotTableName, rows: readonly SnapshotRow[]): Promise<SnapshotRow[]>;
  /** Inserts rows by their columns; a column a row lacks takes its default. */
  insert(table: SnapshotTableName, rows: readonly SnapshotRow[]): Promise<void>;
  /** Sets `column` of the rows of `table` with `id`. */
  setColumn(
    table: SnapshotTableName,
    column: string,
    values: readonly { id: string; value: unknown }[],
  ): Promise<void>;
}

export interface SearchRepository {
  /** Tasks, cards and chats matching every word of `query` (the last as a prefix), best first. */
  search(query: string, projectId: ProjectId | undefined, limit: number): Promise<SearchHit[]>;
  /**
   * The assistant text around the message that posted the card, searched with the card. No
   * writer calls it yet: transcripts are not in the database.
   */
  setCardContext(itemId: ItemId, text: string): Promise<void>;
}

/** A write captured on a machine, to be applied on the hub (see `enableOutboxCapture`). */
export interface OutboxOp {
  /** Commit order; never reused. */
  seq: number;
  id: string;
  /** The table written. */
  tbl: string;
  /** `insert`, `update`, `delete`; for agents `runtime` or `title`. */
  op: string;
  /** The written row's key. */
  key: string;
  /** The whole row after the write, by column; for a delete, the old row's id and agent. */
  row: Record<string, unknown> | null;
  /** The count of migrations the writer's database had run. */
  schema: number;
  at: string;
}

export interface OutboxRepository {
  /** Ops with a seq above `seq`, oldest first, at most `limit`. */
  after(seq: number, limit: number): Promise<OutboxOp[]>;
  /** Deletes the ops at or below `upTo`, which the hub has applied. */
  ack(upTo: number): Promise<void>;
  /**
   * Adds an op the triggers do not write, after the ops already there. The row is stored whole;
   * `schema` and `at` are filled in.
   */
  append(op: { tbl: string; op: string; key: string; row: Record<string, unknown> }): Promise<void>;
}

/** On the hub: how far each machine's outbox has been applied. */
export interface MachineOutboxRepository {
  /** The last seq applied from `machineId`; 0 before the first. */
  appliedSeq(machineId: string): Promise<number>;
  setAppliedSeq(machineId: string, seq: number): Promise<void>;
}

export interface Repositories {
  projects: ProjectRepository;
  boards: BoardRepository;
  items: BoardItemRepository;
  agents: AgentRepository;
  marks: AgentMarkRepository;
  sessions: AgentSessionRepository;
  legacyEntries: LegacyEntryRepository;
  settings: SettingsRepository;
  githubSummaries: GithubSummaryRepository;
  push: PushRepository;
  secrets: SecretRepository;
  mcpServers: McpServerRepository;
  mcpServerStatus: McpServerStatusRepository;
  tasks: TaskRepository;
  taskDependencies: TaskDependencyRepository;
  asks: AskRepository;
  taskEvents: TaskEventRepository;
  taskCatchups: TaskCatchupRepository;
  boardSlots: BoardSlotRepository;
  projectFolders: ProjectFolderRepository;
  search: SearchRepository;
  outbox: OutboxRepository;
  machineOutbox: MachineOutboxRepository;
  snapshot: SnapshotRepository;
  handoffGuards: HandoffGuardRepository;
}

export interface TransactionRunner {
  /**
   * Runs `work` in one transaction, which sees one snapshot of the database. `work` may run
   * again when the transaction conflicts with a concurrent one: it does only database and clock
   * work and keeps its effects in its result.
   */
  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T>;
}

export interface Clock {
  now(): Timestamp;
}

/** Fans project events out to whoever watches that project. */
export interface EventPublisher {
  publish(projectId: ProjectId, event: ProjectEvent): void;
}

/** Fans the owner's board's events out to whoever watches it. */
export interface BoardEventPublisher {
  publishBoard(event: BoardEvent): void;
}

/**
 * Directories under the home directory. Every method resolves symlinks first and rejects a
 * path whose real location is outside home with PathNotAllowedError.
 */
export interface FileSystem {
  /** Real path of the home directory. */
  home(): Promise<string>;
  /** Real path of an existing directory; NotFoundError when missing or not a directory. */
  realDir(path: string): Promise<string>;
  /** Subdirectories, sorted by name; hidden ones and ones resolving outside home left out. */
  listDirs(path: string): Promise<DirEntry[]>;
  /** Creates `name` inside `parent` (fine if it exists) and returns its real path. */
  mkdir(parent: string, name: string): Promise<string>;
  isGitRepo(path: string): Promise<boolean>;
  /** Urls of the git remotes of the repository at `path`, as configured; empty for none or no repository. */
  gitRemoteUrls(path: string): Promise<string[]>;

  // Inside a project folder `root`, for file windows. `path` is relative to `root` in canonical
  // form (`ProjectFilePath`); PathNotAllowedError when it resolves outside `root`, NotFoundError
  // when it is missing.

  /** The file or folder at `path`, with its real path for reading. */
  statInside(root: string, path: string): Promise<FileStat & { realPath: string }>;
  /**
   * The folder's entries. Left out: `.git`, `node_modules`, `target`, entries git ignores, and
   * symlinks that are broken or lead outside `root`.
   */
  listInside(root: string, path: string): Promise<FileEntry[]>;
  /**
   * Paths of the files under `root`, relative to it, at most `max`. In a git repository: tracked
   * and untracked files git does not ignore. Elsewhere a walk that skips `.git`,
   * `node_modules` and `target`. `truncated` when there were more.
   */
  listAll(root: string, max: number): Promise<{ paths: string[]; truncated: boolean }>;
  /** Up to `maxBytes` from the start of the file at a real path from `statInside`. */
  readHead(realPath: string, maxBytes: number): Promise<Uint8Array>;
  /**
   * Creates the file at `path` with `data`, and its missing parent folders, all inside `root`.
   * Never replaces anything: false when the file exists already. The file appears whole or not
   * at all.
   */
  writeNewInside(root: string, path: string, data: Uint8Array): Promise<boolean>;
}

/** One line holding matches; `ranges` are `[start, end)` offsets into `text` (UTF-16 units). */
export interface TextSearchHit {
  /** As the search reports it: relative to the searched folder. */
  path: string;
  /** 1-based. */
  line: number;
  /** The whole line, without its line break. */
  text: string;
  ranges: [number, number][];
}

export interface TextSearchOptions {
  caseSensitive: boolean;
  /** Stop after this many matching lines in all; `truncated` when there were more. */
  maxLines: number;
  /** Matching lines taken from one file at most. */
  maxPerFile: number;
  /** Abandons the search (the request that asked for it went away). */
  signal?: AbortSignal;
}

/**
 * Plain-text search (the query as typed, not a pattern) over the files under a folder, skipping
 * what git ignores and the folders `FileSystem.listInside` leaves out. Never follows symlinks.
 * UnavailableError when the search tool is missing.
 */
export interface TextSearch {
  search(
    root: string,
    query: string,
    options: TextSearchOptions,
  ): Promise<{ hits: TextSearchHit[]; truncated: boolean }>;
}

/** What one computer offers on its folders: files, git, GitHub (through `gh`) and text search. */
export interface IoPorts {
  fs: FileSystem;
  git: GitSource;
  github: GithubSource;
  textSearch: TextSearch;
}

/** A project's folder with the ports of the computer that holds it. */
export interface ProjectIo extends IoPorts {
  /** Real path of the project folder on that computer. */
  root: string;
}

/**
 * Agents' transcripts as the chat shows them: Claude Code's session files merged with the marks.
 * The agent host reads them; the api asks the host.
 */
export interface TranscriptReader {
  /** The agent's first `limit` entries (of the given kinds, when set), oldest first. */
  listFirst(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]>;
  /** The agent's last `limit` entries (of the given kinds, when set), oldest first. */
  listRecent(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]>;
  /**
   * The entries of the sub-agent run that tool call `toolUseId` started, in file order; empty
   * when no session file of the agent holds that run.
   */
  stepEntries(agentId: AgentId, toolUseId: string): Promise<AgentEntry[]>;
  /** The agent's transcript entry `entryId`; null when its transcript has none. */
  findEntry(agentId: AgentId, entryId: EntryId): Promise<AgentEntry | null>;
}

/** Claude logins available on the box (the `claude-account` tool). */
export interface AccountDirectory {
  list(): Promise<Account[]>;
  /**
   * The CLAUDE_CONFIG_DIR of the account `ref` points at, a login email or an account name
   * (`resolveAccountRef`); NotFoundError when none does.
   */
  configDir(ref: string): Promise<string>;
}

/** Adds accounts to the `claude-account` tool. */
export interface AccountAdmin {
  /** Creates the account; nothing happens when it exists. */
  add(name: string): Promise<void>;
  /** Drops cached listings, after a change they would not show yet. */
  refresh(): void;
}

/** What `claude auth status` says about one config dir; nothing else of its answer is kept. */
export interface AuthStatus {
  loggedIn: boolean;
  email: string | null;
  /** `subscriptionType`, e.g. `max`. */
  plan: string | null;
}

/** Claude Code's login state per CLAUDE_CONFIG_DIR, on this machine. */
export interface AccountAuth {
  /** Cached for about a minute; null when the CLI gave no answer that could be read. */
  status(configDir: string): Promise<AuthStatus | null>;
  /** Drops the cached status, after a sign-in or sign-out. */
  forget(configDir: string): void;
  logout(configDir: string): Promise<void>;
}

/**
 * Interactive sign-ins (`claude auth login`), at most one per account. A finished one keeps its
 * result for a short while, so a repeated request reads it.
 */
export interface AccountLogins {
  current(name: string): AccountLogin | null;
  /** Starts a sign-in, or returns the one running; resolves once the sign-in URL is known. */
  start(name: string, configDir: string): Promise<AccountLogin>;
  /** Sends the code to the running sign-in and resolves with its outcome; NotFoundError: none. */
  submit(name: string, code: string): Promise<AccountLogin>;
  /** Stops the sign-in and forgets it. */
  cancel(name: string): void;
}

/** An account, its login email and its CLAUDE_CONFIG_DIR (null: not found), which readings name. */
export interface AccountDir {
  name: string;
  identity: string | null;
  configDir: string | null;
}

/**
 * Plan usage readings that an outside tool writes per Claude account, one entry per account given.
 * Reading may start a refresh in the background when the readings are old; `refreshing` says one
 * is under way.
 */
export interface QuotaSource {
  read(accounts: readonly AccountDir[]): Promise<{ quota: AccountQuota[]; refreshing: boolean }>;
  /** Writes newer readings now, or waits for the refresh under way; bounded by its timeout. */
  refresh(): Promise<void>;
}

/**
 * Issues and pull requests of a GitHub repository. Failures that the user can act on (no `gh`,
 * not signed in, unknown repository) resolve to `{ ok: false }` with a readable message.
 */
export interface GithubSource {
  /** `cwd` is the project folder: the machine's `gh` may pick the account from it. */
  items(repo: string, numbers: readonly number[], cwd: string): Promise<GithubItemsResponse>;
  /** One issue or PR with its comments, reviews and checks; `cwd` as for `items`. */
  detail(repo: string, number: number, cwd: string): Promise<GithubDetailResponse>;
  /** A pull request's unified diff as `gh pr diff` prints it; `cwd` as for `items`. */
  pullRequestDiff(
    repo: string,
    number: number,
    cwd: string,
  ): Promise<{ ok: true; text: string } | { ok: false; message: string }>;
}

/**
 * Writes short summaries with a model, in a run of its own: no tools, no saved session, nothing
 * the user sees as an agent. Failures resolve to `{ ok: false }` with a readable message.
 */
export interface Summarizer {
  summarize(input: {
    model: string;
    /** Instructions; `prompt` carries the material. */
    system: string;
    prompt: string;
    /**
     * Larger limits for a long answer than a short summary's. Only a summarizer that runs the
     * model in its own process applies them; one that asks over the internal link ignores them.
     */
    limits?: SummarizeLimits;
  }): Promise<{ ok: true; text: string; model: string } | { ok: false; message: string }>;
}

export interface SummarizeLimits {
  maxOutputTokens: number;
  timeoutMs: number;
}

/** What a diff compares: both null is the working tree against `HEAD`. */
export interface GitRange {
  base: string | null;
  head: string | null;
}

export type GitResult<T> =
  { ok: true; value: T } | { ok: false; reason: 'not_git' | 'bad_ref' | 'failed'; message: string };

export interface GitDiffFiles {
  /** The base as resolved (the default branch's name when none was given); null for the working tree. */
  base: string | null;
  head: string | null;
  /** Whether the new side is what the project folder holds. */
  openable: boolean;
  files: DiffFile[];
  truncated: boolean;
}

/**
 * Read-only git access for diff windows, run in the project folder. Every ref is checked to be
 * a commit before use; paths are relative to the folder.
 */
export interface GitSource {
  /** Local branches, most recently committed first. */
  branches(cwd: string): Promise<GitResult<GitBranch[]>>;
  /** Changed files, with untracked ones (not ignored) for the working tree. */
  files(cwd: string, range: GitRange): Promise<GitResult<GitDiffFiles>>;
  /** The unified diff of one file, or null when it is over `maxBytes`. */
  patch(
    cwd: string,
    range: GitRange,
    file: DiffFile,
    maxBytes: number,
  ): Promise<GitResult<string | null>>;
  /**
   * A file as committed on one side: the merge base for `old`, the head for `new`. Never the
   * working tree; read that through the file system.
   */
  blob(
    cwd: string,
    range: GitRange,
    side: 'old' | 'new',
    path: string,
    maxBytes: number,
  ): Promise<GitResult<DiffSide>>;
  /**
   * Whether the head is already part of the base (their merge base is the head), so the range
   * shows no changes: a pull request merged with a merge commit, for one.
   */
  headInBase(cwd: string, range: GitRange): Promise<GitResult<boolean>>;
  /** The URL a remote fetches from, or null when there is no such remote. */
  remoteUrl(cwd: string, remote: string): Promise<string | null>;
  /**
   * Fetches each `source` ref of `remote` into the local ref `target`, replacing what it held.
   * Writes only those refs: never the working tree, `HEAD`, the index or `FETCH_HEAD`.
   */
  fetchRefs(
    cwd: string,
    remote: string,
    refs: readonly { source: string; target: string }[],
  ): Promise<GitResult<void>>;
}
