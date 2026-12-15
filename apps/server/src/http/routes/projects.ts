import type { AgentUseCases, ProjectUseCases } from '@modelboard/core';
import type {
  BoardSnapshotResponse,
  CreateAgentResponse,
  DeleteProjectsResponse,
  ListProjectsResponse,
  ProjectResponse,
} from '@modelboard/shared';
import {
  CreateAgentInput,
  CreateProjectInput,
  DeleteProjectsInput,
  UpdateProjectPatch,
  MachineId,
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
    const { project, created } = await projects.openProject(
      input,
      parseWith(MachineId.optional(), req.query['machine']) ?? null,
    );
    const response: ProjectResponse = { project };
    res.status(created ? 201 : 200).json(response);
  });

  router.patch('/:id', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    const patch = parseWith(UpdateProjectPatch, req.body);
    const response: ProjectResponse = { project: await projects.updateProject(id, patch) };
    res.json(response);
  });

  router.post('/delete', async (req, res) => {
    const { ids } = parseWith(DeleteProjectsInput, req.body);
    const response: DeleteProjectsResponse = { projects: await projects.deleteProjects(ids) };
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
    const { agent, created } = await agents.createAgent(id, input);
    const response: CreateAgentResponse = { agent };
    res.status(created ? 201 : 200).json(response);
  });

  router.get('/:id/events', async (req, res) => {
    const id = parseWith(ProjectId, req.params.id);
    await projects.getProject(id);
    openEventStream(req, res, (send, end) => hub.subscribe(id, send, end));
  });

  return router;
};
