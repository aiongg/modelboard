import { z } from 'zod';
import { DomainError } from '@modelboard/core';
import type { AgentUseCases, ItemUseCases, SettingsUseCases } from '@modelboard/core';
import type {
  AgentResponse,
  BoardItemResponse,
  PickUpAgentResponse,
  ListEntriesResponse,
} from '@modelboard/shared';
import {
  AgentId,
  handoffInstruction,
  ListEntriesQuery,
  messageHasContent,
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

export const agentsRouter = (
  agents: AgentUseCases,
  items: ItemUseCases,
  host: AgentHostClient,
  settings: SettingsUseCases,
): Router => {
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
    // Only an earlier release's client sends a message with the pickup. A repeat sends again:
    // the host stores each message id once.
    const { messageId, text = '', attachments = [] } = input;
    if (messageId !== undefined && pickup) {
      try {
        await host.sendMessage(agent.id, { messageId, text, attachments, source: 'user', pickup });
      } catch (err) {
        // Refused for good: the client puts the text back in the old chat, so close the new
        // one rather than leave an empty chat on the board. A host that is down gets a retry.
        if (err instanceof DomainError && item) await items.deleteItem(item.id);
        throw err;
      }
    }
    const response: PickUpAgentResponse = { agent, item };
    res.status(created ? 201 : 200).json(response);
  });

  router.get('/:id/entries', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const { after } = parseWith(ListEntriesQuery, req.query);
    await agents.getAgent(id);
    const response: ListEntriesResponse = { entries: await host.listEntries(id, after) };
    res.json(response);
  });

  router.get('/:id/steps/:toolUseId', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const toolUseId = parseWith(z.string().min(1).max(200), req.params.toolUseId);
    await agents.getAgent(id);
    const response: ListEntriesResponse = { entries: await host.listStepEntries(id, toolUseId) };
    res.json(response);
  });

  router.post('/:id/messages', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(SendMessageInput, req.body);
    const agent = await agents.getAgent(id);
    const { messageId } = input;
    if (input.handoff === true) {
      await host.sendMessage(id, {
        messageId,
        text: handoffInstruction(await settings.getSettings(), true, agent.taskId !== null),
        attachments: [],
        source: 'user',
        handoff: true,
      });
      res.status(202).end();
      return;
    }
    const taken = await agents.takePickup(id);
    if (!taken && !messageHasContent(input)) {
      // An empty Continue to a chat that no longer waits: a repeat of one that went.
      res.status(202).end();
      return;
    }
    const { text, attachments } = input;
    try {
      await host.sendMessage(id, {
        messageId,
        text,
        attachments,
        source: 'user',
        ...(taken && { pickup: taken.pickup }),
      });
    } catch (err) {
      if (taken) await agents.restorePickup(id, taken.stored);
      throw err;
    }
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
