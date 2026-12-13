import type { AgentId, ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { agentPath, chatsPath, projectPath, type Route } from '../lib/routing/routes.ts';
import { routeStep, type ShellRouteContext } from './shellRoute.ts';

const open = 'w-open' as ProjectId;
const closed = 'w-closed' as ProjectId;
const unknown = 'w-unknown' as ProjectId;
const agentId = 'a-1' as AgentId;

const context = (patch: Partial<ShellRouteContext> = {}): ShellRouteContext => ({
  compact: false,
  lastChat: null,
  settled: true,
  shownOpen: () => true,
  latestTab: () => open,
  project: (id) => (id === open ? { open: true } : id === closed ? { open: false } : undefined),
  ...patch,
});

describe('routeStep', () => {
  it('sends large screens from a tab route to the board', () => {
    expect(routeStep({ kind: 'chats', projectId: open }, context())).toEqual({
      kind: 'redirect',
      path: projectPath(open),
      forgetLastChat: false,
    });
    expect(routeStep({ kind: 'files', projectId: open }, context({ compact: true }))).toEqual({
      kind: 'show',
      projectId: open,
      reopen: false,
    });
  });

  it('opens home on the most recent project: Chats on phones, the board elsewhere', () => {
    const home: Route = { kind: 'home' };
    expect(routeStep(home, context({ compact: true }))).toMatchObject({ path: chatsPath(open) });
    expect(routeStep(home, context())).toMatchObject({ path: projectPath(open) });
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
