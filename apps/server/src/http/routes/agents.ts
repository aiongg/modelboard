import type { AgentUseCases } from '@modelboard/core';
import type {
  AgentResponse,
  BoardItemResponse,
  CreateAgentResponse,
  ListEntriesResponse,
} from '@modelboard/shared';
import {
  AgentId,
  ListEntriesQuery,
  OpenAgentWindowInput,
  PermissionDecisionInput,
  PermissionRequestId,
  PickUpAgentInput,
  SendMessageInput,
  UpdateAgentPatch,
} from '@modelboard/shared';
import { Router } from 'express';
import type { AgentHostClient } from '../../agent-host/client.ts';
import { ignoreHostDown } from '../host-commands.ts';
import { parseWith } from '../validate.ts';

export const agentsRouter = (agents: AgentUseCases, host: AgentHostClient): Router => {
  const router = Router();

  router.patch('/:id', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const patch = parseWith(UpdateAgentPatch, req.body);
    const { agent, runtimeConfigChanged } = await agents.updateAgent(id, patch);
    // A host that is down reads the new row when it next starts the agent.
    if (runtimeConfigChanged) await ignoreHostDown(host.reloadConfig(id), req.log);
    const response: AgentResponse = { agent };
    res.json(response);
  });

  router.post('/:id/window', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(OpenAgentWindowInput, req.body);
    const { item, created } = await agents.openWindow(id, input);
    const response: BoardItemResponse = { item };
    res.status(created ? 201 : 200).json(response);
  });

  router.post('/:id/pickup', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(PickUpAgentInput, req.body);
    const { agent, item, created, pickup } = await agents.pickUp(id, input);
    // A repeat sends again: the host stores each message id once.
    const { messageId, text, attachments } = input;
    await host.sendMessage(agent.id, { messageId, text, attachments, source: 'user', pickup });
    const response: CreateAgentResponse = { agent, item };
    res.status(created ? 201 : 200).json(response);
  });

  router.get('/:id/entries', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const { after } = parseWith(ListEntriesQuery, req.query);
    const response: ListEntriesResponse = { entries: await agents.listEntries(id, after) };
    res.json(response);
  });

  router.post('/:id/messages', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(SendMessageInput, req.body);
    await agents.getAgent(id);
    await host.sendMessage(id, { ...input, source: 'user' });
    res.status(202).end();
  });

  router.post('/:id/interrupt', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    await agents.getAgent(id);
    await host.interrupt(id);
    res.status(202).end();
  });

  router.post('/:id/permissions/:requestId', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const requestId = parseWith(PermissionRequestId, req.params.requestId);
    const input = parseWith(PermissionDecisionInput, req.body);
    await agents.getAgent(id);
    await host.decidePermission(id, requestId, input);
    res.status(202).end();
  });

  return router;
};
