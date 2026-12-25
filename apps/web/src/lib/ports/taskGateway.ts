import type {
  AccountRef,
  AccountSwitchPlan,
  AccountSwitchResponse,
  SwitchTaskAccountInput,
  Agent,
  AgentId,
  Ask,
  AskAnswer,
  AskId,
  BoardEvent,
  BoardSlot,
  BoardSlotRef,
  CatchupRefreshResponse,
  CloseTaskInput,
  CreateTaskInput,
  CreateTaskResponse,
  Timestamp,
  ListTasksResponse,
  MergeTaskResponse,
  ProjectId,
  StartTaskSessionInput,
  StartTaskSessionResponse,
  Task,
  TaskDetailResponse,
  TaskFeedMessage,
  TaskHandoff,
  TaskEventId,
  TaskId,
  TaskListFilter,
  UpdateTaskPatch,
} from '@modelboard/shared';

/**
 * Tasks and their asks, on the hub; every write is safe to repeat. Rejects with `GatewayError`.
 */
export interface TaskGateway {
  listTasks(projectId: ProjectId, lifecycle: TaskListFilter): Promise<ListTasksResponse>;
  /** Closed tasks of every project, newest closure first. */
  listClosed(): Promise<Task[]>;
  getTask(id: TaskId): Promise<TaskDetailResponse>;
  /** What the task's sessions left the ones after them, newest first. */
  listHandoffs(id: TaskId): Promise<TaskHandoff[]>;
  createTask(projectId: ProjectId, input: CreateTaskInput): Promise<CreateTaskResponse>;
  updateTask(id: TaskId, patch: UpdateTaskPatch): Promise<Task>;
  closeTask(id: TaskId, input: CloseTaskInput): Promise<Task>;
  reopenTask(id: TaskId, comment: string): Promise<Task>;
  /** Merges the task into `into`, of its project; merging again into the same task changes nothing. */
  mergeTask(id: TaskId, into: TaskId): Promise<MergeTaskResponse>;
  /**
   * What moving the open chats of the task and its sub-tasks to `account` (null: the active one)
   * would do; writes nothing.
   */
  previewAccountSwitch(
    id: TaskId,
    account: AccountRef | null,
    handoffAboveTokens: number,
  ): Promise<AccountSwitchPlan>;
  /** Moves those chats; the same `input.id` again changes nothing. */
  switchAccount(id: TaskId, input: SwitchTaskAccountInput): Promise<AccountSwitchResponse>;
  markSeen(id: TaskId): Promise<Task>;
  /** Starts a session on the task; the same `sessionId` again starts nothing more. */
  startSession(id: TaskId, input: StartTaskSessionInput): Promise<StartTaskSessionResponse>;
  /** Makes the chat `agentId` the task's first session; adopting again changes nothing. */
  adopt(id: TaskId, agentId: AgentId): Promise<Agent>;
  /** Closes the chat and stops its agent; closing again changes nothing. */
  closeChat(agentId: AgentId, requestedAt: Timestamp): Promise<Agent>;
  reopenChat(agentId: AgentId): Promise<Agent>;
  setDependencies(id: TaskId, dependsOn: readonly TaskId[]): Promise<void>;
  /** Replaces the brief; the same `changeId` again changes nothing. */
  changeBrief(id: TaskId, changeId: TaskEventId, text: string): Promise<Task>;
  answerAsk(id: AskId, answer: AskAnswer): Promise<Ask>;
  /** Asks for a fresh catch-up; the text arrives as a `task.catchup` event. Safe to repeat. */
  refreshCatchup(id: TaskId): Promise<CatchupRefreshResponse>;
}

/** The owner's board on this instance: which task or chat fills each slot. */
export interface BoardSlotGateway {
  list(): Promise<BoardSlot[]>;
  place(ref: BoardSlotRef, index: number): Promise<BoardSlot[]>;
  remove(ref: BoardSlotRef): Promise<BoardSlot[]>;
  removeMany(refs: readonly BoardSlotRef[]): Promise<BoardSlot[]>;
  restore(slots: readonly BoardSlot[]): Promise<BoardSlot[]>;
}

export interface FeedHandlers<T> {
  /** The stream is (re)connected; what was sent while it was down is lost. */
  readonly onOpen: () => void;
  readonly onMessage: (message: T) => void;
}

/**
 * Every project's open tasks: a snapshot on each
 * (re)connect, then changes. `close` stops it for good.
 */
export type ConnectTaskFeed = (handlers: FeedHandlers<TaskFeedMessage>) => { close(): void };

/** The board's slot changes. */
export type ConnectBoardEvents = (handlers: FeedHandlers<BoardEvent>) => { close(): void };
