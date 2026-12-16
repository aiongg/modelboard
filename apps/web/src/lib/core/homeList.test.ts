import type { ProjectId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { pinnedList, projectChoices } from './homeList.ts';

describe('pinnedList', () => {
  it('keeps pinned rows only, in board order', () => {
    const rows = [
      { id: 'old', slot: null },
      { id: 'pin2', slot: 4 },
      { id: 'pin1', slot: 0 },
    ];
    expect(pinnedList(rows).map((r) => r.id)).toEqual(['pin1', 'pin2']);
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
