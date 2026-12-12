import type { AgentId, WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { agentPath, chatsPath, workspacePath, type Route } from '../lib/routing/routes.ts';
import { routeStep, type ShellRouteContext } from './shellRoute.ts';

const open = 'w-open' as WorkspaceId;
const closed = 'w-closed' as WorkspaceId;
const unknown = 'w-unknown' as WorkspaceId;
const agentId = 'a-1' as AgentId;

const context = (patch: Partial<ShellRouteContext> = {}): ShellRouteContext => ({
  compact: false,
  lastChat: null,
  settled: true,
  shownOpen: () => true,
  latestTab: () => open,
  workspace: (id) => (id === open ? { open: true } : id === closed ? { open: false } : undefined),
  ...patch,
});

describe('routeStep', () => {
  it('sends large screens from a tab route to the board', () => {
    expect(routeStep({ kind: 'chats', workspaceId: open }, context())).toEqual({
      kind: 'redirect',
      path: workspacePath(open),
      forgetLastChat: false,
    });
    expect(routeStep({ kind: 'files', workspaceId: open }, context({ compact: true }))).toEqual({
      kind: 'show',
      workspaceId: open,
      reopen: false,
    });
  });

  it('opens home on the most recent workspace: Chats on phones, the board elsewhere', () => {
    const home: Route = { kind: 'home' };
    expect(routeStep(home, context({ compact: true }))).toMatchObject({ path: chatsPath(open) });
    expect(routeStep(home, context())).toMatchObject({ path: workspacePath(open) });
    expect(routeStep(home, context({ latestTab: () => undefined }))).toEqual({
      kind: 'show',
      workspaceId: null,
      reopen: false,
    });
  });

  it('brings the Chat tab back to the last chat', () => {
    const lastChat = { workspaceId: open, agentId };
    expect(
      routeStep({ kind: 'chat', workspaceId: open }, context({ compact: true, lastChat })),
    ).toMatchObject({ kind: 'redirect', path: agentPath(open, agentId) });
  });

  it('reopens a closed workspace and waits for machines before leaving an unknown one', () => {
    expect(routeStep({ kind: 'workspace', workspaceId: closed }, context())).toEqual({
      kind: 'show',
      workspaceId: closed,
      reopen: true,
    });
    const route: Route = { kind: 'workspace', workspaceId: unknown };
    expect(routeStep(route, context({ settled: false }))).toEqual({ kind: 'stay' });
    expect(routeStep(route, context({ lastChat: { workspaceId: unknown, agentId } }))).toEqual({
      kind: 'redirect',
      path: '/',
      forgetLastChat: true,
    });
  });

  it('keeps the board beneath history, or shows the most recent one', () => {
    expect(routeStep({ kind: 'usage' }, context())).toEqual({ kind: 'stay' });
    expect(routeStep({ kind: 'history' }, context({ shownOpen: () => false }))).toEqual({
      kind: 'show',
      workspaceId: open,
      reopen: false,
    });
  });
});
