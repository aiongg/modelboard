import type { ProjectUseCases } from '@modelboard/core';
import type { ListCommandsResponse } from '@modelboard/shared';
import { AccountName, ProjectId } from '@modelboard/shared';
import { Router } from 'express';
import type { AgentHostClient } from '../../agent-host/client.ts';
import { parseWith } from '../validate.ts';

/** Mounted at `/projects/:projectId/commands`: the folder's slash commands and skills. */
export const commandsRouter = (projects: ProjectUseCases, host: AgentHostClient): Router => {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res) => {
    const id = parseWith(ProjectId, (req.params as { projectId?: unknown }).projectId);
    const { account } = req.query;
    const { path } = await projects.getProject(id);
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
