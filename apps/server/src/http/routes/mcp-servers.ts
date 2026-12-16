import { NotFoundError } from '@modelboard/core';
import type { McpServerUseCases } from '@modelboard/core';
import type { McpOAuthConnectResponse, McpServerListResponse } from '@modelboard/shared';
import { McpOAuthConnectInput, ProjectId, SetMcpServerInput } from '@modelboard/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { McpOAuth } from '../mcp-oauth.ts';
import { requestOrigin } from '../mcp-oauth.ts';
import { parseWith } from '../validate.ts';

/**
 * Mounted at /api/mcp-servers. Secret references go out as `{ secret: name }`; the route never
 * resolves them. `?projectId=` lists the servers whose scope includes that project. Each list carries the
 * statuses of its servers. `/:id/oauth/connect` starts a sign-in; `DELETE /:id/oauth` signs out.
 */
export const mcpServersRouter = (mcpServers: McpServerUseCases, oauth: McpOAuth): Router => {
  const router = Router();

  router.get('/', async (req, res) => {
    const projectId = parseWith(ProjectId.optional(), req.query['projectId']);
    const [servers, statuses] = await Promise.all([
      mcpServers.list(projectId),
      mcpServers.statuses(),
    ]);
    const listed = new Set(servers.map((s) => s.id));
    const response: McpServerListResponse = {
      servers,
      statuses: statuses.filter((s) => listed.has(s.serverId)),
    };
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

  router.post('/:id/check', async (req, res) => {
    const id = parseWith(z.uuid(), req.params.id);
    if (!(await mcpServers.checkNow(id))) throw new NotFoundError('mcp server', id);
    res.status(204).end();
  });

  router.post('/:id/oauth/connect', async (req, res) => {
    const id = parseWith(z.uuid(), req.params.id);
    const { returnTo } = parseWith(McpOAuthConnectInput, req.body ?? {});
    const origin = requestOrigin(req.get('origin'), req.protocol, req.get('host'));
    const response: McpOAuthConnectResponse = {
      authorizeUrl: await oauth.connect(id, returnTo, origin),
    };
    res.json(response);
  });

  router.delete('/:id/oauth', async (req, res) => {
    await oauth.disconnect(parseWith(z.uuid(), req.params.id));
    res.status(204).end();
  });

  return router;
};

/** `GET /api/mcp/oauth/callback`: the authorization server's redirect, checked by its state. */
export const mcpOAuthCallbackRouter = (oauth: McpOAuth): Router => {
  const router = Router();
  router.get('/', async (req, res) => {
    res.redirect(303, await oauth.callback(req.query));
  });
  return router;
};
