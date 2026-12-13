import type { AgentId, ProjectId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { chatViewPath, settingsPath, taskPath, type Route } from '../lib/routing/routes.ts';
import { routeStep, type ShellRouteContext } from './shellRoute.ts';

const open = 'w-open' as ProjectId;
const agentId = 'a-1' as AgentId;
const sessionId = 'a-2' as AgentId;
const taskId = 't-1' as TaskId;

const context = (patch: Partial<ShellRouteContext> = {}): ShellRouteContext => ({
  tasksLoaded: true,
  agentTask: (id) => (id === sessionId ? taskId : id === agentId ? null : undefined),
  agentProject: (id) => (id === agentId || id === sessionId ? open : undefined),
  taskProject: (id) => (id === taskId ? open : undefined),
  ...patch,
});

const redirectTo = (path: string) => ({ kind: 'redirect', path });

describe('routeStep', () => {
  it('shows the board, Closed, and a task or chat with its project streaming', () => {
    expect(routeStep({ kind: 'home' }, context())).toEqual({ kind: 'show', projectId: null });
    expect(routeStep({ kind: 'closed' }, context())).toEqual({ kind: 'show', projectId: null });
    expect(routeStep({ kind: 'task', taskId }, context())).toMatchObject({ projectId: open });
    expect(routeStep({ kind: 'chatView', agentId }, context())).toMatchObject({ projectId: open });
  });

  it('sends a session in the chat route to its task', () => {
    expect(routeStep({ kind: 'chatView', agentId: sessionId }, context())).toEqual(
      redirectTo(taskPath(taskId)),
    );
  });

  it('sends canvas routes on: an agent to its task or chat, the rest to the board', () => {
    expect(routeStep({ kind: 'agent', projectId: open, agentId: sessionId }, context())).toEqual(
      redirectTo(taskPath(taskId)),
    );
    expect(routeStep({ kind: 'agent', projectId: open, agentId }, context())).toEqual(
      redirectTo(chatViewPath(agentId)),
    );
    const unknownAgent = 'a-9' as AgentId;
    const route: Route = { kind: 'agent', projectId: open, agentId: unknownAgent };
    expect(routeStep(route, context({ tasksLoaded: false }))).toEqual({ kind: 'stay' });
    expect(routeStep(route, context())).toEqual(redirectTo(chatViewPath(unknownAgent)));
    expect(routeStep({ kind: 'project', projectId: open }, context())).toEqual(redirectTo('/'));
    expect(routeStep({ kind: 'chats', projectId: open }, context())).toEqual(redirectTo('/'));
    expect(routeStep({ kind: 'settings', projectId: open, section: 'device' }, context())).toEqual(
      redirectTo(settingsPath(null, 'device')),
    );
  });

  it('leaves history and usage over the page beneath', () => {
    expect(routeStep({ kind: 'usage' }, context())).toEqual({ kind: 'stay' });
    expect(routeStep({ kind: 'history' }, context())).toEqual({ kind: 'stay' });
  });
});
