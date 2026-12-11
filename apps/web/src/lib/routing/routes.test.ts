import type { AgentId, WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { parseRoute, routePath, type Route } from './routes.ts';

const workspaceId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as WorkspaceId;
const agentId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AgentId;

describe('routes', () => {
  it('parses and formats every route', () => {
    const routes: Route[] = [
      { kind: 'home' },
      { kind: 'workspace', workspaceId },
      { kind: 'agent', workspaceId, agentId },
    ];
    for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
    expect(parseRoute(`/w/${workspaceId}/`)).toEqual({ kind: 'workspace', workspaceId });
  });

  it('rejects unknown paths and malformed ids', () => {
    for (const path of ['/x', '/w/not-a-uuid', `/w/${workspaceId}/a/nope`, `/w/${workspaceId}/b`]) {
      expect(parseRoute(path)).toEqual({ kind: 'not_found', path });
    }
  });
});
