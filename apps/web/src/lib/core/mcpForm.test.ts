import type { McpScope, ProjectId, SecretMeta } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  buildMcpInput,
  emptyMcpForm,
  mcpSecretName,
  mcpStatusLabel,
  parseOAuthReturn,
  planKey,
  projectsInFolder,
  scopeLabel,
  shortenPath,
  withoutOAuthReturn,
} from './mcpForm.ts';

const ID = '11111111-1111-4111-8111-111111111111';
const PID1 = '33333333-3333-4333-8333-333333333333' as ProjectId;
const NOW = '2026-01-01T00:00:00.000Z' as SecretMeta['createdAt'];

const stored = (): SecretMeta => ({
  id: '22222222-2222-4222-8222-222222222222',
  projectId: null,
  name: mcpSecretName(ID),
  kind: 'value',
  keyId: 'k1',
  createdAt: NOW,
  updatedAt: NOW,
});

describe('planKey', () => {
  const form = { auth: 'api_key', bearer: false } as const;

  it('keeps a stored key when the field is empty, whatever the scope', () => {
    expect(planKey(form, '', stored(), () => 'new')).toEqual({ action: 'keep' });
  });

  it('replaces the stored key under the same id when a value is typed', () => {
    const plan = planKey({ ...form, bearer: true }, ' abc ', stored(), () => 'new');
    expect(plan).toEqual({ action: 'set', id: stored().id, value: 'Bearer abc' });
  });

  it('needs a key for a new api-key server, and drops it when auth changes', () => {
    expect(planKey(form, '', undefined, () => 'new').action).toBe('missing');
    expect(planKey({ ...form, auth: 'none' }, '', stored(), () => 'new')).toEqual({
      action: 'delete',
      id: stored().id,
    });
  });
});

describe('buildMcpInput', () => {
  it('points the header at the key secret and never carries a value', () => {
    const result = buildMcpInput({
      ...emptyMcpForm(ID),
      name: 'github',
      url: 'https://example.com/mcp',
      auth: 'api_key',
    });
    expect(result).toMatchObject({
      input: { headers: { Authorization: { secret: mcpSecretName(ID) } }, env: {} },
    });
  });

  it('puts the key in env for a stdio server and splits arguments by line', () => {
    const result = buildMcpInput({
      ...emptyMcpForm(ID),
      name: 'local',
      transport: 'stdio',
      command: 'npx',
      args: '-y\n\n pkg ',
      auth: 'api_key',
      keyName: 'API_KEY',
    });
    expect(result).toMatchObject({
      input: { args: ['-y', 'pkg'], env: { API_KEY: { secret: mcpSecretName(ID) } }, url: null },
    });
  });

  it('builds each scope and refuses an empty or relative one', () => {
    const base = { ...emptyMcpForm(ID), name: 'docs', url: 'https://x.dev/mcp' };
    expect(buildMcpInput({ ...base, scopeKind: 'projects', projectIds: [PID1] })).toMatchObject({
      input: { scope: { kind: 'projects', projectIds: [PID1] } },
    });
    expect(buildMcpInput({ ...base, scopeKind: 'folder', folder: ' /a/craft ' })).toMatchObject({
      input: { scope: { kind: 'folder', path: '/a/craft' } },
    });
    expect(buildMcpInput({ ...base, scopeKind: 'projects' })).toEqual({
      error: 'Select at least one project.',
    });
    expect(buildMcpInput({ ...base, scopeKind: 'folder', folder: 'craft' })).toHaveProperty(
      'error',
    );
  });

  it('reports a bad name', () => {
    expect(
      buildMcpInput({ ...emptyMcpForm(ID), name: 'Bad Name', url: 'https://x.dev' }),
    ).toHaveProperty('error');
  });
});

describe('mcpStatusLabel', () => {
  const oauth = { enabled: true, auth: 'oauth', oauthSecretId: null } as const;

  it('asks for sign-in when an oauth server has no tokens and no status', () => {
    expect(mcpStatusLabel(oauth, undefined)).toBe('Needs sign-in');
    expect(mcpStatusLabel({ ...oauth, oauthSecretId: 's' }, undefined)).toBe('Not used yet');
  });

  it('labels each state', () => {
    expect(mcpStatusLabel(oauth, { state: 'checking', message: null })).toBe('Checking…');
    expect(mcpStatusLabel(oauth, { state: 'connected', message: null })).toBe('Connected');
    expect(mcpStatusLabel(oauth, { state: 'needs_sign_in', message: null })).toBe('Needs sign-in');
    expect(mcpStatusLabel(oauth, { state: 'error', message: 'boom' })).toBe('Error: boom');
  });
});

describe('scope display', () => {
  const key = (id: ProjectId): string => (id === 'a' ? 'DS' : 'CG');

  it('names the projects, or shortens a folder keeping its tail', () => {
    const projects: McpScope = {
      kind: 'projects',
      projectIds: ['a' as ProjectId, 'b' as ProjectId],
    };
    expect(scopeLabel({ kind: 'all' }, key, '/home/me')).toBe('All');
    expect(scopeLabel(projects, key, '/home/me')).toBe('CG, DS');
    expect(scopeLabel({ kind: 'folder', path: '/home/me/src' }, key, '/home/me')).toBe('~/src');
    expect(shortenPath('/home/me/work/clients/craft-apps/', '/home/me')).toBe(
      '~/…/clients/craft-apps',
    );
    expect(shortenPath('/srv/very/long/directory/name/craft-apps', '/home/me', 20)).toBe(
      '/…/name/craft-apps',
    );
  });

  it('lists the projects a folder matches, not its name-sharing siblings', () => {
    const all = [
      { id: '1', path: '/a/craft' },
      { id: '2', path: '/a/craft/app' },
      { id: '3', path: '/a/craft-apps' },
    ];
    expect(projectsInFolder('/a/craft', all).map((p) => p.id)).toEqual(['1', '2']);
    expect(projectsInFolder('craft', all)).toEqual([]);
  });
});

describe('oauth return', () => {
  it('reads the result and strips its parameters', () => {
    expect(parseOAuthReturn('?oauth=error&server=a&message=denied')).toEqual({
      kind: 'error',
      message: 'denied',
    });
    expect(parseOAuthReturn('?x=1')).toBeNull();
    expect(withoutOAuthReturn('?oauth=connected&server=a&x=1')).toBe('?x=1');
    expect(withoutOAuthReturn('?oauth=connected&server=a')).toBe('');
  });
});
