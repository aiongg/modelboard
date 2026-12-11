import type { AgentId, ItemId, WorkspaceId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  folderCandidates,
  folderSources,
  parseOmniQuery,
  rankOmni,
  type OmniCandidate,
  type OmniTarget,
} from './omniSearch.ts';

const candidate = (
  key: string,
  target: OmniTarget,
  title: string,
  extra: Partial<OmniCandidate> = {},
): OmniCandidate => ({
  key,
  target,
  title,
  detail: null,
  current: false,
  recentAt: null,
  ...extra,
});

const workspace = (name: string, recentAt: number, current = false) =>
  candidate(`ws:${name}`, { kind: 'workspace', workspaceId: name as WorkspaceId }, name, {
    detail: `~/src/${name}`,
    recentAt,
    current,
  });
const chat = (title: string, recentAt: number) =>
  candidate(`chat:${title}`, { kind: 'chat', agentId: title as AgentId }, title, {
    current: true,
    recentAt,
  });
const note = (title: string) =>
  candidate(`note:${title}`, { kind: 'window', itemId: title as ItemId, itemKind: 'note' }, title, {
    current: true,
  });
const action = (title: string) =>
  candidate(`action:${title}`, { kind: 'action', action: 'tidy' }, title);
const file = (path: string) =>
  candidate(`file:${path}`, { kind: 'file', path }, path, { current: true });

const options = { limit: 20, canCreateChat: true };
const titles = (input: string, candidates: OmniCandidate[], opts = options) =>
  rankOmni(parseOmniQuery(input), candidates, opts).map((r) => r.candidate.title);

describe('rankOmni', () => {
  const candidates = [
    workspace('modelboard', 3, true),
    workspace('website', 2),
    workspace('notes', 1),
    chat('Deploy notes', 20),
    chat('Fix login', 30),
    note('Release notes'),
    action('Tidy windows'),
    file('docs/notes.md'),
  ];

  it('lists recent chats, then other workspaces, for an empty query', () => {
    expect(titles('', candidates)).toEqual(['Fix login', 'Deploy notes', 'website', 'notes']);
  });

  it('ranks better matches first and ends with New chat and a search of chat text', () => {
    const result = rankOmni(parseOmniQuery('notes'), candidates, options);
    expect(result.map((r) => r.candidate.title)).toEqual([
      'notes',
      'docs/notes.md',
      'Release notes',
      'Deploy notes',
      'notes',
      'notes',
    ]);
    expect(result.slice(-2).map((r) => r.candidate.target)).toEqual([
      { kind: 'newChat', text: 'notes' },
      { kind: 'history', text: 'notes' },
    ]);
  });

  it('offers only the search of chat text after its prefix', () => {
    const result = rankOmni(parseOmniQuery('! rate limit'), candidates, options);
    expect(result.map((r) => r.candidate.target)).toEqual([
      { kind: 'history', text: 'rate limit' },
    ]);
  });

  it("puts the shown workspace's things ahead of equal matches elsewhere", () => {
    const both = [workspace('website', 2), note('website')];
    const kinds = rankOmni(parseOmniQuery('website'), both, options).map(
      (r) => r.candidate.target.kind,
    );
    expect(kinds).toEqual(['window', 'workspace', 'newChat', 'history']);
  });

  it('narrows to one kind with a prefix', () => {
    expect(titles('>tid', candidates)).toEqual(['Tidy windows']);
    expect(titles('/notes', candidates)).toEqual(['docs/notes.md']);
    expect(titles('#', candidates)).toEqual(['modelboard', 'website', 'notes']);
    expect(titles('@log', candidates)).toEqual(['Fix login', 'log', 'log']);
  });

  it('matches a path detail and marks the matched characters', () => {
    const [first] = rankOmni(parseOmniQuery('src/web'), candidates, options);
    expect(first?.candidate.title).toBe('website');
    expect(first?.titleHits).toEqual([]);
    expect(first?.detailHits.length).toBe(7);
  });

  it('keeps a candidate that matched elsewhere, and offers no New chat without a workspace', () => {
    const hit = candidate('server', { kind: 'chat', agentId: 'x' as AgentId }, 'Old chat', {
      matchedScore: 1,
    });
    expect(titles('database', [hit], { limit: 20, canCreateChat: false })).toEqual([
      'Old chat',
      'database',
    ]);
  });
});

describe('folders', () => {
  it('lists the home folder, the folders holding workspaces, and a typed folder', () => {
    const sources = folderSources(['/h/src/app', '/h/work/site', '/h/src/lib'], '/h', {
      scope: 'all',
      text: '~/play/x',
    });
    expect(sources).toEqual(['/h', '/h/src', '/h/work', '/h/play']);
  });

  it('offers only folders that are not workspaces yet, once each', () => {
    const entries = [
      { name: 'app', path: '/h/src/app' },
      { name: 'new', path: '/h/src/new' },
      { name: 'new', path: '/h/src/new' },
    ];
    const found = folderCandidates(entries, new Set(['/h/src/app']), (p) => p.replace('/h', '~'));
    expect(found.map((c) => c.detail)).toEqual(['~/src/new']);
  });
});
