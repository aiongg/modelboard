import type { AgentUseCases, WorkspaceUseCases } from '@modelboard/core';
import type {
  BoardSnapshotResponse,
  CreateAgentResponse,
  ListClosedChatsResponse,
  ListWorkspacesResponse,
  WorkspaceResponse,
} from '@modelboard/shared';
import {
  CreateAgentInput,
  CreateWorkspaceInput,
  ListClosedChatsQuery,
  UpdateWorkspacePatch,
  WorkspaceId,
} from '@modelboard/shared';
import { Router } from 'express';
import type { RealtimeHub } from '../realtime-hub.ts';
import { openEventStream } from '../sse.ts';
import { parseWith } from '../validate.ts';

export const workspacesRouter = (
  workspaces: WorkspaceUseCases,
  agents: AgentUseCases,
  hub: RealtimeHub,
): Router => {
  const router = Router();

  router.get('/', async (_req, res) => {
    const response: ListWorkspacesResponse = { workspaces: await workspaces.listWorkspaces() };
    res.json(response);
  });

  router.post('/', async (req, res) => {
    const input = parseWith(CreateWorkspaceInput, req.body);
    const { workspace, created } = await workspaces.openWorkspace(input);
    const response: WorkspaceResponse = { workspace };
    res.status(created ? 201 : 200).json(response);
  });

  router.patch('/:id', async (req, res) => {
    const id = parseWith(WorkspaceId, req.params.id);
    const patch = parseWith(UpdateWorkspacePatch, req.body);
    const response: WorkspaceResponse = { workspace: await workspaces.updateWorkspace(id, patch) };
    res.json(response);
  });

  router.get('/:id/board', async (req, res) => {
    const id = parseWith(WorkspaceId, req.params.id);
    const response: BoardSnapshotResponse = await workspaces.getBoardSnapshot(id);
    res.json(response);
  });

  router.post('/:id/agents', async (req, res) => {
    const id = parseWith(WorkspaceId, req.params.id);
    const input = parseWith(CreateAgentInput, req.body);
    const { agent, item, created } = await agents.createAgent(id, input);
    const response: CreateAgentResponse = { agent, item };
    res.status(created ? 201 : 200).json(response);
  });

  router.get('/:id/closed-chats', async (req, res) => {
    const id = parseWith(WorkspaceId, req.params.id);
    const { q } = parseWith(ListClosedChatsQuery, req.query);
    const response: ListClosedChatsResponse = { chats: await agents.listClosedChats(id, q) };
    res.json(response);
  });

  router.get('/:id/events', async (req, res) => {
    const id = parseWith(WorkspaceId, req.params.id);
    await workspaces.getWorkspace(id);
    openEventStream(req, res, (send, end) => hub.subscribe(id, send, end));
  });

  return router;
};
