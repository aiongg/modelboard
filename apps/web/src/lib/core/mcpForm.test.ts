import type { ProjectId, SecretMeta } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  buildMcpInput,
  emptyMcpForm,
  mcpSecretName,
  mcpStatusLabel,
  parseOAuthReturn,
  planKey,
  withoutOAuthReturn,
} from './mcpForm.ts';

const ID = '11111111-1111-4111-8111-111111111111';
const PROJECT = 'project-1' as ProjectId;

const NOW = '2026-01-01T00:00:00.000Z' as SecretMeta['createdAt'];

const stored = (projectId: ProjectId | null): SecretMeta => ({
  id: '22222222-2222-4222-8222-222222222222',
  projectId,
  name: mcpSecretName(ID),
  kind: 'value',
  keyId: 'k1',
  createdAt: NOW,
  updatedAt: NOW,
});

describe('planKey', () => {
  const form = { auth: 'api_key', projectId: null, bearer: false } as const;

  it('keeps a stored key when the field is empty', () => {
    expect(planKey(form, '', stored(null), () => 'new')).toEqual({ action: 'keep' });
  });

  it('replaces the stored key under the same id when a value is typed', () => {
    const plan = planKey({ ...form, bearer: true }, ' abc ', stored(null), () => 'new');
    expect(plan).toMatchObject({ action: 'set', id: stored(null).id, value: 'Bearer abc' });
  });

  it('asks for the key again when the scope changed, and replaces the old one', () => {
    expect(planKey({ ...form, projectId: PROJECT }, '', stored(null), () => 'new')).toMatchObject({
      action: 'missing',
    });
    expect(planKey({ ...form, projectId: PROJECT }, 'k', stored(null), () => 'new')).toMatchObject({
      action: 'set',
      id: 'new',
      removeId: stored(null).id,
    });
  });

  it('needs a key for a new api-key server, and drops it when auth changes', () => {
    expect(planKey(form, '', undefined, () => 'new').action).toBe('missing');
    expect(planKey({ ...form, auth: 'none' }, '', stored(null), () => 'new')).toEqual({
      action: 'delete',
      id: stored(null).id,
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
    expect(mcpStatusLabel(oauth, { state: 'connected', message: null })).toBe('Connected');
    expect(mcpStatusLabel(oauth, { state: 'needs_sign_in', message: null })).toBe('Needs sign-in');
    expect(mcpStatusLabel(oauth, { state: 'error', message: 'boom' })).toBe('Error: boom');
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
