import type { AgentId, ItemId, ProjectId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { parseRoute, routePath, type Route } from './routes.ts';

const projectId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as ProjectId;
const agentId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AgentId;
const itemId = '7d8e9f0a-1b2c-4d3e-9f4a-5b6c7d8e9f0a' as ItemId;
const taskId = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d' as TaskId;
const conversationId = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';

describe('routes', () => {
  it('names tasks, chats and Closed by short paths, and rejects ids that are not UUIDs', () => {
    expect(parseRoute(`/t/${taskId}`)).toEqual({ kind: 'task', taskId });
    expect(parseRoute(`/c/${agentId}`)).toEqual({ kind: 'chatView', agentId });
    expect(parseRoute('/closed')).toEqual({ kind: 'closed' });
    expect(parseRoute('/t/MB-142').kind).toBe('not_found');
  });

  it('parses and formats every route', () => {
    const routes: Route[] = [
      { kind: 'home' },
      { kind: 'task', taskId },
      { kind: 'chatView', agentId },
      { kind: 'closed' },
      { kind: 'project', projectId },
      { kind: 'agent', projectId, agentId },
      { kind: 'note', projectId, itemId },
      { kind: 'settings', projectId, section: null },
      { kind: 'settings', projectId, section: 'idle' },
      { kind: 'settings', projectId: null, section: null },
      { kind: 'settings', projectId: null, section: 'device' },
      { kind: 'chats', projectId },
      { kind: 'chats', projectId: null },
      { kind: 'chat', projectId },
      { kind: 'chat', projectId: null },
      { kind: 'files', projectId },
      { kind: 'files', projectId: null },
      { kind: 'history' },
      { kind: 'usage' },
      { kind: 'historyReader', machine: null, conversationId, at: null },
      { kind: 'historyReader', machine: 'laptop', conversationId, at: 12 },
      { kind: 'historyReader', machine: null, conversationId: 'a1b2c3d4e5', at: 0 },
    ];
    for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
    expect(parseRoute(`/p/${projectId}/`)).toEqual({ kind: 'project', projectId });
  });

  it('rejects unknown paths and malformed ids', () => {
    const paths = [
      '/x',
      '/chats/x',
      `/p/${projectId}/files/x`,
      `/p/${projectId}/chats/x`,
      '/settings/nope',
      '/p/not-a-uuid',
      `/p/${projectId}/b`,
      '/history/-/not-a-conversation',
      `/history/Bad_Machine/${conversationId}`,
      `/history/-/${conversationId}/x`,
      `/history/-/${conversationId}/1/2`,
    ];
    for (const path of [...paths, `/p/${projectId}/a/nope`, `/p/${projectId}/n/nope`]) {
      expect(parseRoute(path)).toEqual({ kind: 'not_found', path });
    }
  });
});
