import type { ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { homeList, homeState, projectChoices } from './homeList.ts';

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

describe('homeState', () => {
  it('maps the task statuses to working, to do and idle', () => {
    expect(homeState('working')).toBe('working');
    expect(homeState('queued')).toBe('working');
    expect(homeState('todo')).toBe('todo');
    for (const status of ['asks_you', 'review', 'stalled', 'waiting', 'reported'] as const) {
      expect(homeState(status)).toBe('idle');
    }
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
    project('B', 'bravo', 9),
    project('C', 'charlie', 2),
    project('D', 'delta', 8),
    project('E', 'echo', 7),
    project('F', 'foxtrot', 6),
    project('G', 'golf', 5),
  ];

  it('lists the recently opened projects first, then the rest by name', () => {
    const { recent, rest } = projectChoices(projects, '');
    expect(recent.map((p) => p.key)).toEqual(['B', 'D', 'E', 'F', 'G']);
    expect(rest.map((p) => p.key)).toEqual(['A', 'C']);
  });

  it('matches a query against name and key', () => {
    const { recent, rest } = projectChoices(projects, 'ec');
    expect(recent).toEqual([]);
    expect(rest.map((p) => p.key)).toEqual(['E']);
    expect(projectChoices(projects, 'g').rest.map((p) => p.key)).toEqual(['G']);
  });
});
