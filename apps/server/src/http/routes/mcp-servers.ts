import type { McpServerUseCases } from '@modelboard/core';
import type { McpServerListResponse } from '@modelboard/shared';
import { ProjectId, SetMcpServerInput } from '@modelboard/shared';
import { Router } from 'express';
import { z } from 'zod';
import { parseWith } from '../validate.ts';

/**
 * Mounted at /api/mcp-servers. Secret references go out as `{ secret: name }`; the route never
 * resolves them. `?projectId=` lists the servers in effect in that project.
 */
export const mcpServersRouter = (mcpServers: McpServerUseCases): Router => {
  const router = Router();

  router.get('/', async (req, res) => {
    const projectId = parseWith(ProjectId.optional(), req.query['projectId']);
    const response: McpServerListResponse = { servers: await mcpServers.list(projectId) };
    res.json(response);
  });

  router.put('/:id', async (req, res) => {
    await mcpServers.set(
      parseWith(z.uuid(), req.params.id),
      parseWith(SetMcpServerInput, req.body),
    );
    res.status(204).end();
  });

  router.delete('/:id', async (req, res) => {
    await mcpServers.remove(parseWith(z.uuid(), req.params.id));
    res.status(204).end();
  });

  return router;
};
