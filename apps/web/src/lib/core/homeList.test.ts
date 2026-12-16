import type { ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { homeList, projectChoices, splitOlder } from './homeList.ts';

describe('homeList', () => {
  it('puts pinned rows first in board order, then the rest by latest activity', () => {
    const rows = [
      { id: 'old', activityAt: '2026-01-01T00:00:00Z', slot: null },
      { id: 'pin2', activityAt: '2026-01-05T00:00:00Z', slot: 4 },
      { id: 'new', activityAt: '2026-01-03T00:00:00Z', slot: null },
      { id: 'pin1', activityAt: '2026-01-01T00:00:00Z', slot: 0 },
    ];
    const { pinned, rest } = homeList(rows);
    expect(pinned.map((r) => r.id)).toEqual(['pin1', 'pin2']);
    expect(rest.map((r) => r.id)).toEqual(['new', 'old']);
  });
});

describe('homeList with a project filter', () => {
  it('keeps pinned rows of other projects and filters only the unpinned ones', () => {
    const rows = [
      { id: 'pinOther', project: 'b', activityAt: '2026-01-01T00:00:00Z', slot: 1 },
      { id: 'pinSame', project: 'a', activityAt: '2026-01-01T00:00:00Z', slot: 0 },
      { id: 'restOther', project: 'b', activityAt: '2026-01-03T00:00:00Z', slot: null },
      { id: 'restSame', project: 'a', activityAt: '2026-01-02T00:00:00Z', slot: null },
    ];
    const { pinned, rest } = homeList(rows, (r) => r.project === 'a');
    expect(pinned.map((r) => r.id)).toEqual(['pinSame', 'pinOther']);
    expect(rest.map((r) => r.id)).toEqual(['restSame']);
  });
});

describe('splitOlder', () => {
  it('folds rows with no activity in the last 24 hours', () => {
    const now = Date.parse('2026-01-10T12:00:00Z');
    const rows = [
      { id: 'hour', activityAt: '2026-01-10T11:00:00Z' },
      { id: 'day', activityAt: '2026-01-09T12:00:00Z' },
      { id: 'almost', activityAt: '2026-01-09T12:00:01Z' },
      { id: 'week', activityAt: '2026-01-03T12:00:00Z' },
    ];
    const { recent, older } = splitOlder(rows, now);
    expect(recent.map((r) => r.id)).toEqual(['hour', 'almost']);
    expect(older.map((r) => r.id)).toEqual(['day', 'week']);
  });
});

describe('projectChoices', () => {
  const project = (key: string, name: string, day: number) => ({
    id: key as ProjectId,
    key,
    name,
    lastOpenedAt: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z`,
  });
  const projects = [
    project('A', 'alpha', 1),
    project('B', 'Bravo', 9),
    project('C', 'charlie', 2),
    project('D', 'delta', 8),
    project('E', 'echo', 7),
    project('F', 'foxtrot', 6),
    project('G', 'golf', 5),
  ];

  it('lists every project alphabetically by name, ignoring case', () => {
    expect(projectChoices(projects, '').map((p) => p.key)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
    ]);
  });

  it('keeps the projects matching each word of a query against name and key', () => {
    expect(projectChoices(projects, 'ec').map((p) => p.key)).toEqual(['E']);
    expect(projectChoices(projects, 'g').map((p) => p.key)).toEqual(['G']);
    expect(projectChoices(projects, 'o').map((p) => p.key)).toEqual(['B', 'E', 'F', 'G']);
  });
});
