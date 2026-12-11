import type { AgentId, ItemId, WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { parseRoute } from './routes.ts';
import { routeTab, tabPath } from './tabs.ts';

const workspaceId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as WorkspaceId;
const other = '1f1c2a4e-1b2c-4d5e-8f90-123456789abc' as WorkspaceId;
const agentId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AgentId;
const itemId = '7d8e9f0a-1b2c-4d3e-9f4a-5b6c7d8e9f0a' as ItemId;

describe('tabs', () => {
  it('puts each route under its tab', () => {
    const w = `/w/${workspaceId}`;
    const cases: [string, string][] = [
      ['/chats', 'chats'],
      [`${w}/chats`, 'chats'],
      ['/chat', 'chat'],
      [`${w}/chat`, 'chat'],
      [`${w}/a/${agentId}`, 'chat'],
      [`${w}/files`, 'files'],
      ['/', 'board'],
      [w, 'board'],
      [`${w}/n/${itemId}`, 'board'],
      [`${w}/f/${itemId}`, 'board'],
      [`${w}/settings`, 'board'],
    ];
    for (const [path, tab] of cases) expect(routeTab(parseRoute(path)), path).toBe(tab);
  });

  it('returns to the last chat, in its own workspace', () => {
    const last = { workspaceId: other, agentId };
    expect(tabPath('chat', workspaceId, last)).toBe(`/w/${other}/a/${agentId}`);
    expect(tabPath('chat', workspaceId, null)).toBe(`/w/${workspaceId}/chat`);
    expect(tabPath('chats', workspaceId, last)).toBe(`/w/${workspaceId}/chats`);
    expect(tabPath('files', workspaceId, last)).toBe(`/w/${workspaceId}/files`);
    expect(tabPath('board', null, last)).toBe('/');
  });
});
