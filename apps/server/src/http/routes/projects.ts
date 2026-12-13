import type { AgentUseCases, ProjectUseCases } from '@modelboard/core';
import type {
  BoardSnapshotResponse,
  CreateAgentResponse,
  ListClosedChatsResponse,
  ListProjectsResponse,
  ProjectResponse,
} from '@modelboard/shared';
import {
  CreateAgentInput,
  CreateProjectInput,
  ListClosedChatsQuery,
  UpdateProjectPatch,
  ProjectId,
} from '@modelboard/shared';
import { Router } from 'express';
import type { RealtimeHub } from '../realtime-hub.ts';
import { openEventStream } from '../sse.ts';
import { parseWith } from '../validate.ts';

export const projectsRouter = (
  projects: ProjectUseCases,
  agents: AgentUseCases,
  hub: RealtimeHub,
): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const response: ListProjectsResponse = { projects: await projects.listProjects() };
    res.json(response);
  });

  router.post('/', async (req, res) => {
    const input = parseWith(CreateProjectInput, req.body);
    const { project, created } = await projects.openProject(input);
    const response: ProjectResponse = { project };
    res.status(created ? 201 : 200).json(response);
  });

  router.patch('/:id', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    const patch = parseWith(UpdateProjectPatch, req.body);
    const response: ProjectResponse = { project: await projects.updateProject(id, patch) };
    res.json(response);
  });

  router.get('/:id/board', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    const response: BoardSnapshotResponse = await projects.getBoardSnapshot(id);
    res.json(response);
  });

  router.post('/:id/agents', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    const input = parseWith(CreateAgentInput, req.body);
    const { agent, item, created } = await agents.createAgent(id, input);
    const response: CreateAgentResponse = { agent, item };
    res.status(created ? 201 : 200).json(response);
  });

  router.get('/:id/closed-chats', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    const { q } = parseWith(ListClosedChatsQuery, req.query);
    const response: ListClosedChatsResponse = { chats: await agents.listClosedChats(id, q) };
    res.json(response);
  });

  router.get('/:id/events', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    await projects.getProject(id);
    openEventStream(req, res, (send, end) => hub.subscribe(id, send, end));
  });

  return router;
};
