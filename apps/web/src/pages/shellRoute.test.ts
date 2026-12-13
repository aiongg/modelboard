import type { AgentId, ProjectId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  agentPath,
  chatViewPath,
  chatsPath,
  settingsPath,
  taskPath,
  type Route,
} from '../lib/routing/routes.ts';
import { routeStep, type ShellRouteContext } from './shellRoute.ts';

const open = 'w-open' as ProjectId;
const closed = 'w-closed' as ProjectId;
const unknown = 'w-unknown' as ProjectId;
const agentId = 'a-1' as AgentId;
const sessionId = 'a-2' as AgentId;
const taskId = 't-1' as TaskId;

const context = (patch: Partial<ShellRouteContext> = {}): ShellRouteContext => ({
  compact: true,
  lastChat: null,
  tasksLoaded: true,
  agentTask: (id) => (id === sessionId ? taskId : id === agentId ? null : undefined),
  agentProject: (id) => (id === agentId || id === sessionId ? open : undefined),
  taskProject: (id) => (id === taskId ? open : undefined),
  taskSession: (id) => (id === taskId ? { projectId: open, agentId: sessionId } : undefined),
  settled: true,
  shownOpen: () => true,
  latestTab: () => open,
  project: (id) => (id === open ? { open: true } : id === closed ? { open: false } : undefined),
  ...patch,
});

const large = (patch: Partial<ShellRouteContext> = {}) => context({ compact: false, ...patch });
const redirectTo = (path: string) => ({ kind: 'redirect', path, forgetLastChat: false });

describe('routeStep on large screens', () => {
  it('shows the board, Closed, and a task or chat with its project streaming', () => {
    expect(routeStep({ kind: 'home' }, large())).toEqual({
      kind: 'show',
      projectId: null,
      reopen: false,
    });
    expect(routeStep({ kind: 'closed' }, large())).toMatchObject({ kind: 'show', projectId: null });
    expect(routeStep({ kind: 'task', taskId }, large())).toMatchObject({ projectId: open });
    expect(routeStep({ kind: 'chatView', agentId }, large())).toMatchObject({ projectId: open });
  });

  it('sends a session in the chat route to its task', () => {
    expect(routeStep({ kind: 'chatView', agentId: sessionId }, large())).toEqual(
      redirectTo(taskPath(taskId)),
    );
  });

  it('sends canvas routes on: an agent to its task or chat, the rest to the board', () => {
    expect(routeStep({ kind: 'agent', projectId: open, agentId: sessionId }, large())).toEqual(
      redirectTo(taskPath(taskId)),
    );
    expect(routeStep({ kind: 'agent', projectId: open, agentId }, large())).toEqual(
      redirectTo(chatViewPath(agentId)),
    );
    const unknownAgent = 'a-9' as AgentId;
    const route: Route = { kind: 'agent', projectId: open, agentId: unknownAgent };
    expect(routeStep(route, large({ tasksLoaded: false }))).toEqual({ kind: 'stay' });
    expect(routeStep(route, large())).toEqual(redirectTo(chatViewPath(unknownAgent)));
    expect(routeStep({ kind: 'project', projectId: open }, large())).toEqual(redirectTo('/'));
    expect(routeStep({ kind: 'chats', projectId: open }, large())).toEqual(redirectTo('/'));
    expect(routeStep({ kind: 'settings', projectId: open, section: 'device' }, large())).toEqual(
      redirectTo(settingsPath(null, 'device')),
    );
  });
});

describe('routeStep on small screens', () => {
  it('opens a task or chat route on its chat page', () => {
    expect(routeStep({ kind: 'task', taskId }, context())).toEqual(
      redirectTo(agentPath(open, sessionId)),
    );
    expect(routeStep({ kind: 'chatView', agentId }, context())).toEqual(
      redirectTo(agentPath(open, agentId)),
    );
    expect(routeStep({ kind: 'closed' }, context())).toEqual(redirectTo('/'));
  });

  it('shows a tab route', () => {
    expect(routeStep({ kind: 'files', projectId: open }, context({ compact: true }))).toEqual({
      kind: 'show',
      projectId: open,
      reopen: false,
    });
  });

  it('opens home on the most recent project: Chats on phones, the board elsewhere', () => {
    const home: Route = { kind: 'home' };
    expect(routeStep(home, context({ compact: true }))).toMatchObject({ path: chatsPath(open) });
    expect(
      routeStep({ kind: 'settings', projectId: null, section: null }, context()),
    ).toMatchObject({
      path: settingsPath(open),
    });
    expect(routeStep(home, context({ latestTab: () => undefined }))).toEqual({
      kind: 'show',
      projectId: null,
      reopen: false,
    });
  });

  it('brings the Chat tab back to the last chat', () => {
    const lastChat = { projectId: open, agentId };
    expect(
      routeStep({ kind: 'chat', projectId: open }, context({ compact: true, lastChat })),
    ).toMatchObject({ kind: 'redirect', path: agentPath(open, agentId) });
  });

  it('reopens a closed project and waits for machines before leaving an unknown one', () => {
    expect(routeStep({ kind: 'project', projectId: closed }, context())).toEqual({
      kind: 'show',
      projectId: closed,
      reopen: true,
    });
    const route: Route = { kind: 'project', projectId: unknown };
    expect(routeStep(route, context({ settled: false }))).toEqual({ kind: 'stay' });
    expect(routeStep(route, context({ lastChat: { projectId: unknown, agentId } }))).toEqual({
      kind: 'redirect',
      path: '/',
      forgetLastChat: true,
    });
  });

  it('keeps the board beneath history, or shows the most recent one', () => {
    expect(routeStep({ kind: 'usage' }, context())).toEqual({ kind: 'stay' });
    expect(routeStep({ kind: 'history' }, context({ shownOpen: () => false }))).toEqual({
      kind: 'show',
      projectId: open,
      reopen: false,
    });
  });
});
