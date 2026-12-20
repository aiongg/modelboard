import { InvalidInputError, NotFoundError, notesTaskId } from '@modelboard/core';
import type {
  BoardItemRef,
  BoardOperations,
  Clock,
  Repositories,
  TaskSessionUseCases,
  TaskUseCases,
} from '@modelboard/core';
import { API_ERROR_STATUS, newAgentId, newMessageId, TASK_TOOL_NAMES } from '@modelboard/shared';
import type {
  AccountRef,
  Agent,
  AgentId,
  Effort,
  InternalMessageInput,
  ItemId,
  ItemKind,
  ModelId,
  ModelOption,
  Task,
  TaskId,
} from '@modelboard/shared';
import { LinkError } from '../link/http.ts';
import type { PeerDirectory } from './peer.ts';

/**
 * Called after a session's `handoff` recorded its handoff card. The runtime (track B2b) ends
 * the session and starts the next on the same task (`startTaskSession` with `handoffFrom`).
 */
export type HandoffHook = (request: { sessionId: AgentId; taskId: TaskId }) => Promise<void>;

export interface TaskToolDeps {
  repos: Pick<Repositories, 'agents' | 'tasks' | 'projects' | 'items' | 'taskDependencies'>;
  tasks: TaskUseCases;
  taskSessions: TaskSessionUseCases;
  board: BoardOperations;
  /** Sends an agent a message, starting its worker if need be. */
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
  /** Stops an agent's worker; nothing when none runs. */
  stop: (agentId: AgentId) => Promise<void>;
  /** The models offered on the computer that runs a project's agents: null, this one. */
  models: (machineId: string | null) => Promise<ModelOption[]>;
  /**
   * Changes an agent's model and effort from its next turn on, with the chat's line about it;
   * whether anything changed.
   */
  changeRunConfig: (
    agentId: AgentId,
    patch: { model?: ModelId | undefined; effort?: Effort | undefined },
  ) => Promise<boolean>;
  /** For messages to other agents' sessions (`sendAsAgent`). */
  peers: PeerDirectory;
  clock: Clock;
  /** Absent until the runtime switches sessions on handoff (B2b). */
  onHandoff?: HandoffHook | undefined;
}

export interface SessionOptions {
  role?: string | null | undefined;
  model?: ModelId | undefined;
  effort?: Effort | undefined;
  handoffFrom?: AgentId | undefined;
  /** Null: the active account. */
  account?: AccountRef | null | undefined;
  note?: string | undefined;
}

/**
 * Starts a session on the task and sends it the task packet as its first message (design
 * §4.3). `actor` is the owner, or the session that starts it; a session's model, effort and
 * account are the defaults. The web's Start goes through the api's route; handoffs call this.
 */
export const startTaskSession = async (
  deps: Pick<TaskToolDeps, 'taskSessions' | 'sendMessage'>,
  taskId: TaskId,
  options: SessionOptions,
  actor: AgentId | 'owner' | 'system',
  defaults: Partial<Pick<Agent, 'model' | 'effort' | 'account'>> = {},
): Promise<Agent> => {
  const input = {
    sessionId: newAgentId(),
    messageId: newMessageId(),
    ...(options.role !== undefined && { role: options.role }),
    ...(options.model !== undefined && { model: options.model }),
    ...(options.effort !== undefined && { effort: options.effort }),
    ...(options.handoffFrom !== undefined && { handoffFrom: options.handoffFrom }),
    ...(options.account !== undefined && { account: options.account }),
    ...(options.note !== undefined && { note: options.note }),
  };
  // A packet that did not go is sent again with the same ids: the session exists by then, and
  // the worker takes each message id once.
  for (let attempt = 0; ; attempt++) {
    const started = await deps.taskSessions.startSession(taskId, input, actor, defaults);
    try {
      await deps.sendMessage(started.agent.id, { ...started.message, attachments: [] });
      return started.agent;
    } catch (err) {
      const wait = START_RETRY_MS[attempt];
      if (wait === undefined || isRefusal(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
};

/** Waits before sending a new session's packet again. */
const START_RETRY_MS = [200, 1_000, 5_000] as const;

/** The worker refused the message itself (a 4xx other than 409 and 429): sending it again fails too. */
const isRefusal = (err: unknown): boolean => {
  if (!(err instanceof LinkError)) return false;
  const status = API_ERROR_STATUS[err.code];
  return status >= 400 && status < 500 && status !== 409 && status !== 429;
};

export interface CardPost {
  kind: ItemKind;
  data: unknown;
  pinned?: boolean | undefined;
  supersedes?: ItemId | undefined;
}

/** One tool call's view of its caller: the session and the task it works on. */
export interface TaskBinding {
  readonly agentId: AgentId;
  caller(): Promise<Agent>;
  /** The caller's task; a chat has none, which is an error the agent can act on. */
  ownTask(): Promise<TaskId>;
  /** The task an id or key (`AT-20`) names, in any project; an error the agent can act on. */
  resolveTask(ref: string): Promise<Task>;
  /** Posts a card on the task as the caller and journals it. */
  postCard(taskId: TaskId, post: CardPost): Promise<BoardItemRef>;
  /**
   * Throws unless the caller may change the task's cards: its own task, the tasks below it,
   * and the tasks it requested.
   */
  mayWrite(taskId: TaskId): Promise<void>;
  /** The same for the task a card is on; a card that is gone passes (deleting it again). */
  mayWriteCard(cardId: ItemId): Promise<void>;
  /**
   * Throws unless the caller may change the task's resources: what `mayWrite` allows, and the
   * project's Notes to-do. A chat, which works for the owner directly, may change any task's.
   */
  mayWriteResources(taskId: TaskId): Promise<void>;
  /** The same for the task a resource is on; one that is gone passes. */
  mayWriteResource(itemId: ItemId): Promise<void>;
}

export const bindTask = (deps: TaskToolDeps, agentId: AgentId): TaskBinding => {
  let found: Promise<Agent> | undefined;
  const caller = (): Promise<Agent> => {
    found ??= deps.repos.agents.findById(agentId).then((agent) => {
      if (!agent) throw new NotFoundError('agent', agentId);
      return agent;
    });
    return found;
  };
  const mayWrite = async (taskId: TaskId): Promise<void> => {
    const { taskId: own, projectId } = await caller();
    if (own !== null && taskId === own) return;
    if (own !== null) {
      const [target, below] = await Promise.all([
        deps.repos.tasks.findById(taskId),
        deps.repos.tasks.descendantIds(own),
      ]);
      if (
        target?.projectId === projectId &&
        (below.includes(taskId) || target.requesterId === own)
      ) {
        return;
      }
    }
    throw new InvalidInputError(
      'You change resources only on your own task, the tasks below it, the tasks it requested ' +
        'and the Notes to-do',
    );
  };
  const mayWriteResources = async (taskId: TaskId): Promise<void> => {
    const { taskId: own, projectId } = await caller();
    if (own === null || taskId === notesTaskId(projectId)) return;
    await mayWrite(taskId);
  };
  return {
    agentId,
    caller,
    mayWrite,
    mayWriteCard: async (cardId) => {
      const located = await deps.repos.items.findById(cardId);
      if (located?.item.taskId) await mayWrite(located.item.taskId);
    },
    mayWriteResources,
    mayWriteResource: async (itemId) => {
      const located = await deps.repos.items.findById(itemId);
      if (located?.item.taskId) await mayWriteResources(located.item.taskId);
    },
    resolveTask: (ref) => deps.tasks.resolveRef(ref),
    ownTask: async () => {
      const { taskId } = await caller();
      if (taskId === null) {
        throw new InvalidInputError(
          'This chat has no task. Make one with ' +
            `${TASK_TOOL_NAMES.create}({tasks: [...], adopt: true}) if the work is worth keeping.`,
        );
      }
      return taskId;
    },
    postCard: async (taskId, post) => {
      const ref = await deps.board.create(agentId, {
        kind: post.kind,
        data: post.data,
        card: { taskId, pinned: post.pinned, supersedesId: post.supersedes },
      });
      await deps.tasks.appendJournal(
        taskId,
        agentId,
        post.supersedes ? 'card_superseded' : 'card_posted',
        {
          cardId: ref.itemId,
          kind: ref.kind,
          ...(post.supersedes && { supersedesId: post.supersedes }),
        },
      );
      return ref;
    },
  };
};
