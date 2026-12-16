import type { ItemId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { mockupOfSearch, withMockup, withoutMockup } from './mockupRoute.ts';

const cardId = '0b8e6c1d-2f3a-4b5c-8d6e-7f8091a2b3c4' as ItemId;
const taskId = '6f1c3a52-9d4e-4b8a-9c1f-2a3b4c5d6e7f' as TaskId;

describe('mockup routes', () => {
  it('opens over the rail route and the chosen chat, and closing leaves them as they were', () => {
    const before = `?chat=${taskId}&rail=card&id=${cardId}`;
    const open = withMockup(before, { cardId, taskId: null });
    expect(mockupOfSearch(open)).toEqual({ cardId, taskId: null });
    expect(withoutMockup(open)).toBe(before);
  });

  it("names another task's card, and drops a search hit's card", () => {
    const open = withMockup(`?card=${cardId}`, { cardId, taskId });
    expect(mockupOfSearch(open)).toEqual({ cardId, taskId });
    expect(withoutMockup(open)).toBe('');
  });

  it('shows none for a missing or damaged id', () => {
    expect(mockupOfSearch('')).toBeNull();
    expect(mockupOfSearch('?mockup=nope')).toBeNull();
  });
});
