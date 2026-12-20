import { describe, expect, it } from 'vitest';
import { keepEqual, keepUnchangedGroups } from './sameGroups.ts';
import type { TranscriptGroup } from './transcript.ts';

const notice = (id: string, text: string): TranscriptGroup => ({
  kind: 'notice',
  id,
  text,
  tone: 'info',
});

describe('keepUnchangedGroups', () => {
  it('keeps the objects of groups that did not change, and takes the changed and new ones', () => {
    const prev = [notice('a', 'one'), notice('b', 'two')];
    const next = [notice('a', 'one'), notice('b', 'two, longer'), notice('c', 'three')];
    const kept = keepUnchangedGroups(prev, next);
    expect(kept[0]).toBe(prev[0]);
    expect(kept[1]).not.toBe(prev[1]);
    expect(kept[2]).toBe(next[2]);
    expect(kept).toEqual(next);
  });

  it('matches groups by id when one is added before them', () => {
    const prev = [notice('b', 'two')];
    const kept = keepUnchangedGroups(prev, [notice('a', 'one'), notice('b', 'two')]);
    expect(kept[1]).toBe(prev[0]);
  });
});

describe('keepEqual', () => {
  it('keeps equal nested parts of a changed object', () => {
    const prev = { steps: [{ name: 'Read', input: { path: 'a' } }], done: false };
    const next = { steps: [{ name: 'Read', input: { path: 'a' } }], done: true };
    const kept = keepEqual(prev, next);
    expect(kept).not.toBe(prev);
    expect(kept.steps).toBe(prev.steps);
    expect(kept).toEqual(next);
  });

  it('sees a removed key and a shorter array as changes', () => {
    expect(keepEqual<Record<string, number>>({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
    expect(keepEqual([1, 2], [1])).toEqual([1]);
  });
});
