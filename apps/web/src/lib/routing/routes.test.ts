import type { AgentId, ItemId, ProjectId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { newChatPath, parseNewChatSearch, parseRoute, routePath, type Route } from './routes.ts';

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
      { kind: 'agent', projectId, agentId },
      { kind: 'settings', projectId, section: null },
      { kind: 'settings', projectId, section: 'idle' },
      { kind: 'settings', projectId: null, section: null },
      { kind: 'settings', projectId: null, section: 'idle' },
      { kind: 'usage' },
      { kind: 'agents' },
      { kind: 'editGroups' },
      { kind: 'historyReader', machine: null, conversationId, at: null },
      { kind: 'historyReader', machine: 'laptop', conversationId, at: 12 },
      { kind: 'historyReader', machine: null, conversationId: 'a1b2c3d4e5', at: 0 },
    ];
    for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
  });

  it('sends the routes of the removed canvas and tabs to the board', () => {
    const paths = [
      '/chats',
      '/chat',
      '/files',
      `/p/${projectId}`,
      `/p/${projectId}/`,
      `/p/${projectId}/chats`,
      `/p/${projectId}/files`,
      `/p/${projectId}/n/${itemId}`,
      `/p/${projectId}/g/${itemId}`,
      `/p/${projectId}/f/${itemId}`,
      `/p/${projectId}/d/${itemId}`,
    ];
    for (const path of paths) {
      expect(parseRoute(path)).toEqual({ kind: 'legacy' });
      expect(routePath(parseRoute(path))).toBe('/');
    }
  });

  it('rejects unknown paths and malformed ids', () => {
    const paths = [
      '/x',
      '/chats/x',
      `/p/${projectId}/files/x`,
      `/p/${projectId}/chats/x`,
      '/settings/nope',
      '/groups/x',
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

describe('new chat route', () => {
  const project = projectId;
  const task = taskId;

  it('keeps project, task and slot in its query', () => {
    expect(parseRoute('/new')).toEqual({ kind: 'newChat' });
    const path = newChatPath({ project, task, slot: 3 });
    expect(parseNewChatSearch(path.split('?')[1] ?? '')).toEqual({ project, task, slot: 3 });
  });

  it('reads a missing or bad query as the defaults', () => {
    expect(parseNewChatSearch('')).toEqual({ project: null, task: '', slot: null });
    expect(parseNewChatSearch('project=x&task=y&slot=-1')).toEqual({
      project: null,
      task: '',
      slot: null,
    });
    expect(parseNewChatSearch('task=new').task).toBe('new');
  });
});
