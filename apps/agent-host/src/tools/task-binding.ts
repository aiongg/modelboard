import { InvalidInputError, NotFoundError } from '@modelboard/core';
import type {
  BoardItemRef,
  BoardOperations,
  Clock,
  Repositories,
  TaskSessionUseCases,
  TaskUseCases,
} from '@modelboard/core';
import { newAgentId, newItemId, newMessageId, TASK_TOOL_NAMES } from '@modelboard/shared';
import type {
  Agent,
  AgentId,
  Effort,
  InternalMessageInput,
  ItemId,
  ItemKind,
  ModelId,
  TaskId,
} from '@modelboard/shared';
import type { PeerApi } from './peer.ts';

/**
 * Called after a session's `handoff` recorded its handoff card. The runtime (track B2b) ends
 * the session and starts the next on the same task (`startTaskSession` with `handoffFrom`).
 */
export type HandoffHook = (request: {
  sessionId: AgentId;
  taskId: TaskId;
  cardId: ItemId;
}) => Promise<void>;

export interface TaskToolDeps {
  repos: Pick<Repositories, 'agents' | 'tasks' | 'projects'>;
  tasks: TaskUseCases;
  taskSessions: TaskSessionUseCases;
  board: BoardOperations;
  /** Sends an agent a message, starting its worker if need be. */
  sendMessage: (agentId: AgentId, input: InternalMessageInput) => Promise<void>;
  peer: PeerApi;
  clock: Clock;
  onHandoff: HandoffHook;
}

export interface SessionOptions {
  role?: string | null | undefined;
  model?: ModelId | undefined;
  effort?: Effort | undefined;
  handoffFrom?: AgentId | undefined;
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
  const started = await deps.taskSessions.startSession(
    taskId,
    {
      sessionId: newAgentId(),
      itemId: newItemId(),
      messageId: newMessageId(),
      ...(options.role !== undefined && { role: options.role }),
      ...(options.model !== undefined && { model: options.model }),
      ...(options.effort !== undefined && { effort: options.effort }),
      ...(options.handoffFrom !== undefined && { handoffFrom: options.handoffFrom }),
      ...(options.note !== undefined && { note: options.note }),
    },
    actor,
    defaults,
  );
  await deps.sendMessage(started.agent.id, { ...started.message, attachments: [] });
  return started.agent;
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
  /** Posts a card on the task as the caller and journals it. */
  postCard(taskId: TaskId, post: CardPost): Promise<BoardItemRef>;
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
  return {
    agentId,
    caller,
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
