import { describe, expect, it } from 'vitest';
import { recentOrder, type RecentCandidate } from './recent.ts';

const c = (key: string, at: string, asks = false): RecentCandidate => ({ key, at, asks });

describe('recentOrder', () => {
  it('starts newest first, with open asks ahead', () => {
    expect(recentOrder([c('a', '1'), c('b', '3'), c('q', '0', true), c('d', '2')], [])).toEqual([
      'q',
      'b',
      'd',
      'a',
    ]);
  });

  it('keeps rows in place when their times change, and puts new rows on top', () => {
    const previous = ['b', 'd', 'a'];
    expect(recentOrder([c('a', '9'), c('b', '3'), c('d', '2'), c('e', '5')], previous)).toEqual([
      'e',
      'b',
      'd',
      'a',
    ]);
  });

  it('drops the oldest beyond the limit', () => {
    expect(recentOrder([c('a', '1'), c('b', '2'), c('c', '3')], ['a', 'b', 'c'], 2)).toEqual([
      'b',
      'c',
    ]);
  });

  it('moves a row whose ask opened into the asks group', () => {
    expect(recentOrder([c('a', '1', true), c('b', '2')], ['b', 'a'])).toEqual(['a', 'b']);
  });
});
