import type { AgentId, ItemId, WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { parseRoute, routePath, type Route } from './routes.ts';

const workspaceId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as WorkspaceId;
const agentId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AgentId;
const itemId = '7d8e9f0a-1b2c-4d3e-9f4a-5b6c7d8e9f0a' as ItemId;
const conversationId = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';

describe('routes', () => {
  it('parses and formats every route', () => {
    const routes: Route[] = [
      { kind: 'home' },
      { kind: 'workspace', workspaceId },
      { kind: 'agent', workspaceId, agentId },
      { kind: 'note', workspaceId, itemId },
      { kind: 'settings', workspaceId, section: null },
      { kind: 'settings', workspaceId, section: 'idle' },
      { kind: 'settings', workspaceId: null, section: null },
      { kind: 'settings', workspaceId: null, section: 'device' },
      { kind: 'chats', workspaceId },
      { kind: 'chats', workspaceId: null },
      { kind: 'chat', workspaceId },
      { kind: 'chat', workspaceId: null },
      { kind: 'files', workspaceId },
      { kind: 'files', workspaceId: null },
      { kind: 'history' },
      { kind: 'usage' },
      { kind: 'historyReader', machine: null, conversationId, at: null },
      { kind: 'historyReader', machine: 'laptop', conversationId, at: 12 },
      { kind: 'historyReader', machine: null, conversationId: 'a1b2c3d4e5', at: 0 },
    ];
    for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
    expect(parseRoute(`/w/${workspaceId}/`)).toEqual({ kind: 'workspace', workspaceId });
  });

  it('rejects unknown paths and malformed ids', () => {
    const paths = [
      '/x',
      '/chats/x',
      `/w/${workspaceId}/files/x`,
      `/w/${workspaceId}/chats/x`,
      '/settings/nope',
      '/w/not-a-uuid',
      `/w/${workspaceId}/b`,
      '/history/-/not-a-conversation',
      `/history/Bad_Machine/${conversationId}`,
      `/history/-/${conversationId}/x`,
      `/history/-/${conversationId}/1/2`,
    ];
    for (const path of [...paths, `/w/${workspaceId}/a/nope`, `/w/${workspaceId}/n/nope`]) {
      expect(parseRoute(path)).toEqual({ kind: 'not_found', path });
    }
  });
});
