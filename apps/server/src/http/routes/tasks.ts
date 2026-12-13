import type { TaskUseCases } from '@modelboard/core';
import type {
  AskResponse,
  ClosedTasksResponse,
  CreateTaskResponse,
  ListTasksResponse,
  TaskDependenciesResponse,
  TaskDetailResponse,
  TaskResponse,
} from '@modelboard/shared';
import {
  AnswerAskInput,
  AskId,
  CloseTaskInput,
  CreateTaskInput,
  ListTasksQuery,
  ProjectId,
  ReopenTaskInput,
  SetTaskDependenciesInput,
  TaskId,
  UpdateTaskPatch,
} from '@modelboard/shared';
import { Router } from 'express';
import type { Logger } from 'pino';
import type { RealtimeHub } from '../realtime-hub.ts';
import { openEventStream } from '../sse.ts';
import { subscribeTaskFeed } from '../task-feed.ts';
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

/** Mounted at /api: serves /tasks/feed, /tasks/:id… and /asks/:id…. */
export const tasksRouter = (tasks: TaskUseCases, hub: RealtimeHub, logger: Logger): Router => {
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

  router.patch('/tasks/:id', async (req, res) => {
    const patch = parseWith(UpdateTaskPatch, req.body);
    const response: TaskResponse = {
      task: await tasks.updateTask(taskOf(req.params), patch, 'owner'),
    };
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

  router.post('/tasks/:id/seen', async (req, res) => {
    const response: TaskResponse = { task: await tasks.markSeen(taskOf(req.params)) };
    res.json(response);
  });

  router.post('/asks/:id/answer', async (req, res) => {
    const id = parseWith(AskId, req.params.id);
    const answer = parseWith(AnswerAskInput, req.body);
    const response: AskResponse = { ask: await tasks.answerAsk(id, answer, 'owner') };
    res.json(response);
  });

  return router;
};
