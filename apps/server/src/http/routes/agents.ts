import { z } from 'zod';
import type { AgentUseCases, SettingsUseCases } from '@modelboard/core';
import type {
  Agent,
  AgentResponse,
  ForkAgentResponse,
  PickUpAgentResponse,
  ListEntriesResponse,
  RewindAgentResponse,
} from '@modelboard/shared';
import {
  AgentId,
  ForkAgentInput,
  RewindAgentInput,
  handoffInstruction,
  ListEntriesQuery,
  messageHasContent,
  PermissionDecisionInput,
  PermissionRequestId,
  PickUpAgentInput,
  SendMessageInput,
  CloseAgentInput,
  UpdateAgentPatch,
} from '@modelboard/shared';
import { Router } from 'express';
import type { AgentHostClient } from '../../agent-host/client.ts';
import type { ActiveAgentsFeed } from '../active-agents-feed.ts';
import { ignoreHostDown } from '../host-commands.ts';
import { openEventStream } from '../sse.ts';
import { parseWith } from '../validate.ts';

const runSettings = ({ model, effort, account }: Agent) => ({ model, effort, account });

export const agentsRouter = (
  agents: AgentUseCases,
  host: AgentHostClient,
  settings: SettingsUseCases,
  active: ActiveAgentsFeed,
): Router => {
  const router = Router();

  router.get('/active', (req, res) => {
    openEventStream(req, res, (send, end) => active.subscribe(send, end));
  });

  router.patch('/:id', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const patch = parseWith(UpdateAgentPatch, req.body);
    const { agent, before, runtimeConfigChanged } = await agents.updateAgent(id, patch);
    // A host that is down reads the new row when it next starts the agent.
    if (runtimeConfigChanged) {
      const input = { before: runSettings(before), after: runSettings(agent) };
      await ignoreHostDown(host.reloadConfig(id, input), req.log);
    }
    const response: AgentResponse = { agent };
    res.json(response);
  });

  /**
   * Closes a chat and stops its agent. A repeat stops it again, which changes nothing. A close
   * older than the chat's last change (`requestedAt`) leaves it open and running.
   */
  router.post('/:id/close', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const { requestedAt } = parseWith(CloseAgentInput, req.body ?? {});
    const agent = await agents.closeChat(id, requestedAt);
    // A host that is down has no turn of the chat running.
    if (agent.closedAt !== null) await ignoreHostDown(host.stop(id), req.log);
    const response: AgentResponse = { agent };
    res.json(response);
  });

  /** Brings a closed chat back, e.g. the owner's Undo of a close. A repeat changes nothing. */
  router.post('/:id/reopen', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const response: AgentResponse = { agent: await agents.reopenChat(id) };
    res.json(response);
  });

  router.post('/:id/pickup', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(PickUpAgentInput, req.body);
    const { agent, created, pickup } = await agents.pickUp(id, input);
    // Only an earlier release's client sends a message with the pickup. A repeat sends again:
    // the host stores each message id once.
    const { messageId, text = '', attachments = [] } = input;
    if (messageId !== undefined && pickup) {
      await host.sendMessage(agent.id, { messageId, text, attachments, source: 'user', pickup });
    }
    const response: PickUpAgentResponse = { agent };
    res.status(created ? 201 : 200).json(response);
  });

  /**
   * Opens a fork of the chat and answers once its conversation is in place. A host that is down
   * fails the request (503) and the client retries: every step is safe to repeat.
   */
  router.post('/:id/fork', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(ForkAgentInput, req.body);
    const { created } = await agents.forkAgent(id, input);
    await host.forkTranscript(input.agentId);
    // Read again: the host has set the fork's Claude session.
    const response: ForkAgentResponse = { agent: await agents.getAgent(input.agentId) };
    res.status(created ? 201 : 200).json(response);
  });

  /** Answers once the host has stopped the agent and rewound its conversation. */
  router.post('/:id/rewind', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(RewindAgentInput, req.body);
    const response: RewindAgentResponse = { agent: await host.rewind(id, input) };
    res.json(response);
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
    const response: ListEntriesResponse = { entries: await host.stepEntries(id, toolUseId) };
    res.json(response);
  });

  router.post('/:id/messages', async (req, res) => {
    const id = parseWith(AgentId, req.params.id);
    const input = parseWith(SendMessageInput, req.body);
    let agent = await agents.getAgent(id);
    // A message to a closed chat brings it back.
    if (agent.closedAt !== null) agent = await agents.reopenChat(id);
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
    const { text, attachments, model, effort } = input;
    try {
      // The row changes now and the message carries the change, which the host applies as the
      // message's turn starts: a turn already running keeps its model. A retry finds the row
      // changed and sends the same message, which the host stores once.
      const config =
        model === undefined && effort === undefined
          ? undefined
          : await agents
              .updateAgent(id, {
                ...(model !== undefined && { model }),
                ...(effort !== undefined && { effort }),
              })
              .then((r) => ({ before: runSettings(r.before), after: runSettings(r.agent) }));
      await host.sendMessage(id, {
        messageId,
        text,
        attachments,
        source: 'user',
        ...(taken && { pickup: taken.pickup }),
        ...(config && { config }),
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
