import type { WorkspaceUseCases } from '@modelboard/core';
import type { ListCommandsResponse } from '@modelboard/shared';
import { AccountName, WorkspaceId } from '@modelboard/shared';
import { Router } from 'express';
import type { AgentHostClient } from '../../agent-host/client.ts';
import { parseWith } from '../validate.ts';

/** Mounted at `/workspaces/:workspaceId/commands`: the folder's slash commands and skills. */
export const commandsRouter = (workspaces: WorkspaceUseCases, host: AgentHostClient): Router => {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res) => {
    const id = parseWith(WorkspaceId, (req.params as { workspaceId?: unknown }).workspaceId);
    const { account } = req.query;
    const { path } = await workspaces.getWorkspace(id);
    const response: ListCommandsResponse = {
      commands: await host.listCommands(
        path,
        account === undefined ? null : parseWith(AccountName, account),
      ),
    };
    res.set('Cache-Control', 'no-store').json(response);
  });

  return router;
};
