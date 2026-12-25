import type { AgentId, EntryId, ItemId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import type { RailTarget } from '../core/railStack.ts';
import { railOfSearch, railSearch } from './railRoute.ts';

const agentId = '6f1c3a52-9d4e-4b8a-9c1f-2a3b4c5d6e7f' as AgentId;
const id = '0b8e6c1d-2f3a-4b5c-8d6e-7f8091a2b3c4';

describe('rail routes', () => {
  it('round-trips every rail target through the query string', () => {
    const targets: RailTarget[] = [
      { kind: 'card', cardId: id as ItemId },
      { kind: 'card', cardId: id as ItemId, taskId: agentId as string as TaskId },
      { kind: 'task', taskId: id as TaskId },
      { kind: 'session', agentId },
      { kind: 'session', agentId, entryId: 'msg_01:2' as EntryId },
      { kind: 'handoffs' },
      { kind: 'step', agentId, toolUseId: 'toolu_01' },
      { kind: 'file', path: 'src/a b.ts', from: 3, to: 9, note: 'Here & there' },
      { kind: 'file', path: '' },
    ];
    for (const target of targets) {
      expect(railOfSearch(railSearch(target))).toEqual({ target });
    }
  });

  it('reads the overview, no rail, and a damaged target as the overview', () => {
    expect(railOfSearch(`?${railSearch(null)}`)).toEqual({ target: null });
    expect(railOfSearch('card=x')).toBeNull();
    expect(railOfSearch('')).toBeNull();
    expect(railOfSearch('rail=card&id=nope')).toEqual({ target: null });
  });
});
