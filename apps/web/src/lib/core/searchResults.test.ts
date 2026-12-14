import { newAgentId, newItemId, newProjectId, newTaskId } from '@modelboard/shared';
import type { AgentId, SearchHit, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { NavItemView } from '../../components/types.ts';
import {
  interleaveHits,
  mergeSearchResults,
  type HitResolver,
  type PassageHit,
} from './searchResults.ts';

const projectId = newProjectId();
const row = (id: TaskId | AgentId, kind: 'task' | 'chat', title: string): NavItemView => ({
  id: `${kind}:${id}`,
  ref: { kind, id, machine: null } as NavItemView['ref'],
  projectId,
  projectKey: 'MB',
  color: 'blue',
  machineName: null,
  path: kind === 'task' ? '7' : null,
  title,
  status: 'working',
  pinned: false,
  activityAt: '2026-01-01T00:00:00.000Z',
});

const taskId = newTaskId();
const chatId = newAgentId();
const taskRow = row(taskId, 'task', 'Fix login');
const chatRow = row(chatId, 'chat', 'Login chat');
const resolver: HitResolver = {
  row: (hit) => [taskRow, chatRow].find((r) => r.ref.id === hit.id),
  task: () => ({ projectKey: 'MB', color: 'blue', path: '7' }),
};
const hit = (kind: SearchHit['kind'], id: string, title: string, snippet = ''): SearchHit => ({
  kind,
  id,
  projectId,
  title,
  snippet,
  ...(kind === 'chat' ? {} : { taskId }),
});

describe('mergeSearchResults', () => {
  it('shows local rows first and adds server hits after them', () => {
    const cardId = newItemId();
    const merged = mergeSearchResults(
      [taskRow],
      [hit('chat', chatId, 'Login chat'), hit('card', cardId, 'Screenshot', 'the login form')],
      resolver,
    );
    expect(merged.map((r) => r.id)).toEqual([taskRow.id, chatRow.id, `card:${cardId}`]);
    expect(merged[2]).toMatchObject({ kind: 'card', taskId, path: '7', snippet: 'the login form' });
  });

  it('shows a row found both ways once, with the server snippet', () => {
    const merged = mergeSearchResults(
      [taskRow],
      [hit('task', taskId, 'Fix login', 'cookie')],
      resolver,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ kind: 'row', snippet: 'cookie' });
  });

  it('leaves out hits it cannot place, and a snippet that only repeats the title', () => {
    const merged = mergeSearchResults(
      [],
      [hit('task', newTaskId(), 'Unknown'), hit('chat', chatId, 'Login chat', 'Login chat')],
      resolver,
    );
    expect(merged).toEqual([{ kind: 'row', id: chatRow.id, item: chatRow, snippet: '' }]);
  });
});

describe('passages in mergeSearchResults', () => {
  const passage = (seq: number): PassageHit => ({
    machine: null,
    conversationId: 'c1',
    seq,
    title: 'Audio cache',
    snippet: { text: 'keeps audio', highlights: [[6, 11]] },
  });

  it('alternates passages with the server hits, after the local rows', () => {
    const merged = mergeSearchResults(
      [taskRow],
      [hit('chat', chatId, 'Login chat')],
      resolver,
      [passage(1), passage(2)],
    );
    expect(merged.map((r) => r.kind)).toEqual(['row', 'row', 'passage', 'passage']);
    expect(merged[2]).toMatchObject({
      id: 'passage:-:c1:1',
      runs: [
        { text: 'keeps ', hit: false },
        { text: 'audio', hit: true },
      ],
    });
  });
});

describe('interleaveHits', () => {
  it('alternates machines by rank', () => {
    const a = [hit('task', 'a1', 'a1'), hit('task', 'a2', 'a2')];
    const b = [hit('task', 'b1', 'b1')];
    expect(interleaveHits([a, b]).map((h) => h.id)).toEqual(['a1', 'b1', 'a2']);
  });
});
