import type { Timestamp, Project, ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import {
  byRecent,
  dropIndex,
  filterByPath,
  nextTabIndex,
  openTabs,
  tabAfterClose,
} from './tabs.ts';

const ws = (id: string, path: string, tabIndex: number | null, lastOpenedAt: string): Project => ({
  id: id as ProjectId,
  path,
  key: 'WS',
  numberingProjectId: null,
  deletedAt: null,
  taskKey: 'WS',
  color: 'blue',
  machineId: null,
  remotes: [],
  open: tabIndex !== null,
  tabIndex,
  createdAt: '2026-01-01T00:00:00.000Z' as Timestamp,
  lastOpenedAt: lastOpenedAt as Timestamp,
});

const a = ws('a', '/home/me/aiongg/modelboard', 1, '2026-01-03T00:00:00.000Z');
const b = ws('b', '/home/me/old/modelboard', 0, '2026-01-01T00:00:00.000Z');
const c = ws('c', '/home/me/notes', null, '2026-01-02T00:00:00.000Z');

describe('tabs', () => {
  it('orders open tabs by tabIndex and history by last opened', () => {
    expect(openTabs([a, b, c]).map((w) => w.id)).toEqual(['b', 'a']);
    expect(byRecent([a, b, c]).map((w) => w.id)).toEqual(['a', 'c', 'b']);
    expect(nextTabIndex(openTabs([a, b, c]))).toBe(2);
    expect(nextTabIndex([])).toBe(0);
  });

  it('filters by every word of the query against the ~ path', () => {
    expect(filterByPath([a, b, c], 'model OLD', '/home/me').map((w) => w.id)).toEqual(['b']);
    expect(filterByPath([a, b, c], '~/n', '/home/me').map((w) => w.id)).toEqual(['c']);
    expect(filterByPath([a, b, c], '  ', '/home/me')).toHaveLength(3);
  });

  it('picks the right neighbour after closing a tab, else the left one', () => {
    const tabs = [b, a];
    expect(tabAfterClose(tabs, b.id)).toBe('a');
    expect(tabAfterClose(tabs, a.id)).toBe('b');
    expect(tabAfterClose([a], a.id)).toBeNull();
  });
});

describe('dropIndex', () => {
  // A wide tab between narrow ones.
  const slots = [
    { left: 0, right: 80 },
    { left: 80, right: 280 },
    { left: 280, right: 360 },
  ];

  it('moves past a neighbour once the leading edge crosses its middle', () => {
    expect(dropIndex(slots, 1, 40)).toBe(1);
    expect(dropIndex(slots, 1, 41)).toBe(2);
    expect(dropIndex(slots, 1, -41)).toBe(0);
    expect(dropIndex(slots, 0, 280)).toBe(2);
  });
});
