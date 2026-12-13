import type { AgentId, ItemId, ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { parseRoute } from './routes.ts';
import { routeTab, tabPath } from './tabs.ts';

const projectId = '6f1c2a4e-1b2c-4d5e-8f90-123456789abc' as ProjectId;
const other = '1f1c2a4e-1b2c-4d5e-8f90-123456789abc' as ProjectId;
const agentId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' as AgentId;
const itemId = '7d8e9f0a-1b2c-4d3e-9f4a-5b6c7d8e9f0a' as ItemId;

describe('tabs', () => {
  it('puts each route under its tab', () => {
    const w = `/p/${projectId}`;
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

  it('returns to the last chat, in its own project', () => {
    const last = { projectId: other, agentId };
    expect(tabPath('chat', projectId, last)).toBe(`/p/${other}/a/${agentId}`);
    expect(tabPath('chat', projectId, null)).toBe(`/p/${projectId}/chat`);
    expect(tabPath('chats', projectId, last)).toBe(`/p/${projectId}/chats`);
    expect(tabPath('files', projectId, last)).toBe(`/p/${projectId}/files`);
    expect(tabPath('board', null, last)).toBe('/');
  });
});
