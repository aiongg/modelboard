import { NotFoundError } from '@modelboard/core';
import type { TaskSessionUseCases, TaskUseCases } from '@modelboard/core';
import type {
  AccountSwitchPlanResponse,
  AccountSwitchResponse,
  Agent,
  AgentResponse,
  AskResponse,
  CatchupRefreshResponse,
  ClosedTasksResponse,
  PermissionRequestId,
  CreateTaskResponse,
  ListTasksResponse,
  MergeTaskResponse,
  StartTaskSessionResponse,
  TaskDependenciesResponse,
  TaskDetailResponse,
  TaskHandoffsResponse,
  TaskResponse,
} from '@modelboard/shared';
import {
  AccountSwitchQuery,
  ChangeBriefInput,
  AdoptChatInput,
  AnswerAskInput,
  AskId,
  permissionDecisionOf,
  CloseTaskInput,
  CreateTaskInput,
  ListTasksQuery,
  MergeTaskInput,
  ProjectId,
  ReopenTaskInput,
  SetTaskDependenciesInput,
  StartTaskSessionInput,
  SwitchTaskAccountInput,
  TaskId,
  UpdateTaskPatch,
} from '@modelboard/shared';
import { Router } from 'express';
import type { Logger } from 'pino';
import type { RealtimeHub } from '../realtime-hub.ts';
import { openEventStream } from '../sse.ts';
import { subscribeTaskFeed } from '../task-feed.ts';
import { HostUnavailableError } from '../../agent-host/client.ts';
import { ignoreHostDown } from '../host-commands.ts';
import type { AgentHostClient } from '../../agent-host/client.ts';
import { parseWith } from '../validate.ts';

/** A project's tasks, mounted at `/projects/:projectId/tasks`. The browser acts as the owner. */
export const projectTasksRouter = (tasks: TaskUseCases): Router => {
  const router = Router({ mergeParams: true });

  const projectOf = (params: unknown): ProjectId =>
    parseWith(ProjectId, (params as { projectId?: unknown }).projectId);

  router.get('/', async (req, res) => {
    const { lifecycle } = parseWith(ListTasksQuery, req.query);
    const response: ListTasksResponse = await tasks.listTasks(projectOf(req.params), lifecycle);
    res.json(response);
  });

  router.post('/', async (req, res) => {
    const input = parseWith(CreateTaskInput, req.body);
    const { task, brief, created } = await tasks.createTask(projectOf(req.params), input, 'owner');
    const response: CreateTaskResponse = { task, brief };
    res.status(created ? 201 : 200).json(response);
  });

  return router;
};

/**
 * Mounted at /api: serves /tasks/feed, /tasks/:id… and /asks/:id…. An answered ask that stands for a session's
 * tool permission request or `AskUserQuestion` call (same id) settles that request.
 */
export const tasksRouter = (
  tasks: TaskUseCases,
  sessions: TaskSessionUseCases,
  host: Pick<
    AgentHostClient,
    'sendMessage' | 'decidePermission' | 'stop' | 'catchupRefresh' | 'reloadConfig'
  >,
  hub: RealtimeHub,
  logger: Logger,
): Router => {
  const router = Router();

  const taskOf = (params: { id?: unknown }): TaskId => parseWith(TaskId, params.id);

  router.get('/tasks/feed', (req, res) => {
    openEventStream(req, res, (send, end) =>
      subscribeTaskFeed(hub, () => tasks.readFeed(), logger, send, end),
    );
  });

  router.get('/tasks/closed', async (_req, res) => {
    const response: ClosedTasksResponse = { tasks: await tasks.listClosed() };
    res.json(response);
  });

  router.get('/tasks/:id', async (req, res) => {
    const response: TaskDetailResponse = await tasks.getTask(taskOf(req.params));
    res.json(response);
  });

  router.get('/tasks/:id/handoffs', async (req, res) => {
    const response: TaskHandoffsResponse = {
      handoffs: await tasks.listHandoffs(taskOf(req.params)),
    };
    res.json(response);
  });

  router.patch('/tasks/:id', async (req, res) => {
    const patch = parseWith(UpdateTaskPatch, req.body);
    const response: TaskResponse = {
      task: await tasks.updateTask(taskOf(req.params), patch, 'owner'),
    };
    res.json(response);
  });

  router.put('/tasks/:id/brief', async (req, res) => {
    const { changeId, text } = parseWith(ChangeBriefInput, req.body);
    const { task } = await tasks.changeBrief(
      taskOf(req.params),
      { changeId, brief: text },
      'owner',
    );
    const response: TaskResponse = { task };
    res.json(response);
  });

  router.put('/tasks/:id/dependencies', async (req, res) => {
    const { dependsOn } = parseWith(SetTaskDependenciesInput, req.body);
    const response: TaskDependenciesResponse = {
      dependencies: await tasks.setDependencies(taskOf(req.params), dependsOn, 'owner'),
    };
    res.json(response);
  });

  router.post('/tasks/:id/close', async (req, res) => {
    const input = parseWith(CloseTaskInput, req.body);
    const response: TaskResponse = {
      task: await tasks.closeTask(taskOf(req.params), input, 'owner'),
    };
    res.json(response);
  });

  router.post('/tasks/:id/reopen', async (req, res) => {
    const { comment } = parseWith(ReopenTaskInput, req.body);
    const response: TaskResponse = {
      task: await tasks.reopenTask(taskOf(req.params), comment, 'owner'),
    };
    res.json(response);
  });

  /**
   * Merges the task into another of its project and stops the sessions that are no longer the
   * live one. A retry changes nothing.
   */
  router.post('/tasks/:id/merge', async (req, res) => {
    const { into } = parseWith(MergeTaskInput, req.body);
    const { task, merged, stop } = await tasks.mergeTask(taskOf(req.params), into, 'owner');
    for (const id of stop) await ignoreHostDown(host.stop(id), req.log);
    const response: MergeTaskResponse = { task, merged };
    res.json(response);
  });

  /** Starts a refresh of the catch-up on the agent host, which runs the model. */
  router.post('/tasks/:id/catchup/refresh', async (req, res) => {
    const response: CatchupRefreshResponse = await host.catchupRefresh(taskOf(req.params));
    res.json(response);
  });

  router.post('/tasks/:id/seen', async (req, res) => {
    const response: TaskResponse = { task: await tasks.markSeen(taskOf(req.params)) };
    res.json(response);
  });

  /**
   * Starts a session on the task with the task packet as its first message. A retry (same
   * session and message ids) sends the packet again, which the host takes once.
   */
  router.post('/tasks/:id/sessions', async (req, res) => {
    const input = parseWith(StartTaskSessionInput, req.body);
    const { agent, created, message } = await sessions.startSession(
      taskOf(req.params),
      input,
      'owner',
    );
    await host.sendMessage(agent.id, { ...message, attachments: [] });
    if (input.message) {
      await host.sendMessage(agent.id, {
        messageId: input.message.id,
        text: input.message.text,
        attachments: [],
        source: 'user',
      });
    }
    const response: StartTaskSessionResponse = { agent };
    res.status(created ? 201 : 200).json(response);
  });

  /** What moving the task's open chats, and its sub-tasks', to an account would do. */
  router.get('/tasks/:id/account-switch', async (req, res) => {
    const { account, handoffAboveTokens } = parseWith(AccountSwitchQuery, req.query);
    const response: AccountSwitchPlanResponse = {
      plan: await sessions.planAccountSwitch(
        taskOf(req.params),
        account ?? null,
        handoffAboveTokens,
      ),
    };
    res.json(response);
  });

  /**
   * Moves the task's open chats, and its sub-tasks', to an account. Chats on the account already
   * are told again, which changes nothing for those told before: a retry reaches the chats a
   * failed first attempt did not.
   */
  router.post('/tasks/:id/account-switch', async (req, res) => {
    const input = parseWith(SwitchTaskAccountInput, req.body);
    const { plan, changed } = await sessions.switchAccount(taskOf(req.params), input);
    const config = ({ model, effort, account }: Agent) => ({ model, effort, account });
    const switched = changed.filter((c) => c.before.account !== c.agent.account);
    const told = new Set(switched.map((c) => c.agent.id));
    await Promise.all([
      ...switched.map(({ before, agent }) =>
        ignoreHostDown(
          host.reloadConfig(agent.id, { before: config(before), after: config(agent) }),
          req.log,
        ),
      ),
      ...plan.already
        .filter((id) => !told.has(id))
        .map((id) => ignoreHostDown(host.reloadConfig(id, { before: null, after: null }), req.log)),
    ]);
    const response: AccountSwitchResponse = { plan, agents: changed.map((c) => c.agent) };
    res.json(response);
  });

  /** The owner makes a chat the task's first session. */
  router.post('/tasks/:id/adopt', async (req, res) => {
    const { agentId } = parseWith(AdoptChatInput, req.body);
    const response: AgentResponse = {
      agent: await sessions.adopt(agentId, taskOf(req.params), null, 'owner'),
    };
    res.json(response);
  });

  router.post('/asks/:id/answer', async (req, res) => {
    const id = parseWith(AskId, req.params.id);
    const answer = parseWith(AnswerAskInput, req.body);
    const ask = await tasks.answerAsk(id, answer, 'owner');
    const decision = permissionDecisionOf(ask);
    if (ask.sessionId !== null && decision !== null) {
      const requestId = ask.id as string as PermissionRequestId;
      try {
        await host.decidePermission(ask.sessionId, requestId, {
          ...decision,
          fromAsk: true,
          ...(ask.answer !== null && { answer: ask.answer }),
        });
      } catch (err) {
        if (err instanceof HostUnavailableError) {
          // The host settles the request when it is back (it reconciles asks on start).
          logger.warn({ err, askId: id }, 'agent host unavailable; the answer waits for it');
        } else if (err instanceof NotFoundError) {
          // No request waits with this id: the ask came from the agent itself, or the request
          // was settled meanwhile (in the permission prompt, perhaps the other way).
          logger.info({ askId: id }, 'no permission request waits on this ask');
        } else {
          throw err;
        }
      }
    }
    const response: AskResponse = { ask };
    res.json(response);
  });

  return router;
};
