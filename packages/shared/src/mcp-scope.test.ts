import { describe, expect, it } from 'vitest';
import type { ProjectId } from './ids.ts';
import { mcpScopeIncludes, normalizeDirectory, type McpScope } from './mcp-servers.ts';

describe('mcpScopeIncludes', () => {
  it('matches a folder and what is below it, not a sibling with the same prefix', () => {
    const scope = { kind: 'folder', path: '/a/craft' } as const;
    expect(mcpScopeIncludes(scope, { id: 'x', path: '/a/craft' })).toBe(true);
    expect(mcpScopeIncludes(scope, { id: 'x', path: '/a/craft/web' })).toBe(true);
    expect(mcpScopeIncludes(scope, { id: 'x', path: '/a//craft/./web/' })).toBe(true);
    expect(mcpScopeIncludes(scope, { id: 'x', path: '/a/craft-apps' })).toBe(false);
    expect(mcpScopeIncludes(scope, { id: 'x', path: '/a' })).toBe(false);
  });

  it('matches listed projects only', () => {
    const scope: McpScope = { kind: 'projects', projectIds: ['p1' as ProjectId] };
    expect(mcpScopeIncludes(scope, { id: 'p1', path: '/x' })).toBe(true);
    expect(mcpScopeIncludes(scope, { id: 'p2', path: '/x' })).toBe(false);
  });

  it('normalizes with a trailing slash', () => {
    expect(normalizeDirectory('/a/b/../c')).toBe('/a/c/');
    expect(normalizeDirectory('/')).toBe('/');
  });
});
