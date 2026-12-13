import type { TaskSessionUseCases, TaskUseCases } from '@modelboard/core';
import type {
  AskResponse,
  CreateTaskResponse,
  ListTasksResponse,
  StartTaskSessionResponse,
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
  StartTaskSessionInput,
  TaskId,
  UpdateTaskPatch,
} from '@modelboard/shared';
import { Router } from 'express';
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

/** Mounted at /api: serves /tasks/:id… and /asks/:id…. */
export const tasksRouter = (
  tasks: TaskUseCases,
  sessions: TaskSessionUseCases,
  host: Pick<AgentHostClient, 'sendMessage'>,
): Router => {
  const router = Router();

  const taskOf = (params: { id?: unknown }): TaskId => parseWith(TaskId, params.id);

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

  /**
   * Starts a session on the task with the task packet as its first message. A retry (same
   * session and message ids) sends the packet again, which the host takes once.
   */
  router.post('/tasks/:id/sessions', async (req, res) => {
    const input = parseWith(StartTaskSessionInput, req.body);
    const { agent, item, created, message } = await sessions.startSession(
      taskOf(req.params),
      input,
      'owner',
    );
    await host.sendMessage(agent.id, { ...message, attachments: [] });
    const response: StartTaskSessionResponse = { agent, item };
    res.status(created ? 201 : 200).json(response);
  });

  router.post('/asks/:id/answer', async (req, res) => {
    const id = parseWith(AskId, req.params.id);
    const answer = parseWith(AnswerAskInput, req.body);
    const response: AskResponse = { ask: await tasks.answerAsk(id, answer, 'owner') };
    res.json(response);
  });

  return router;
};
