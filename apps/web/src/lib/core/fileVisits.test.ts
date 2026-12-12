import { describe, expect, it } from 'vitest';
import { canStep, NO_VISITS, recordVisit, stepVisit, type FileVisit } from './fileVisits.ts';

const visit = (path: string, line: number | null = null, diff = false): FileVisit => ({
  path,
  line,
  diff,
});

const record = (...visits: FileVisit[]) => visits.reduce(recordVisit, NO_VISITS);

describe('file visits', () => {
  it('updates the line of the view already shown instead of adding a visit', () => {
    const visits = record(visit('a.ts'), visit('a.ts', 12));
    expect(visits).toEqual({ list: [visit('a.ts', 12)], at: 0 });
  });

  it('counts a file and its diff as two visits', () => {
    const visits = record(visit('a.ts'), visit('a.ts', null, true));
    expect(visits.list).toHaveLength(2);
  });

  it('drops the visits ahead when a new one follows a step back', () => {
    const visits = record(visit('a.ts'), visit('b.ts'), visit('c.ts'));
    const back = stepVisit(visits, -1);
    expect(back?.target).toEqual(visit('b.ts'));
    const next = recordVisit(back?.visits ?? NO_VISITS, visit('d.ts'));
    expect(next.list.map((v) => v.path)).toEqual(['a.ts', 'b.ts', 'd.ts']);
    expect(canStep(next, 1)).toBe(false);
  });

  it('steps nowhere past either end', () => {
    const visits = record(visit('a.ts'));
    expect(stepVisit(visits, -1)).toBeNull();
    expect(stepVisit(visits, 1)).toBeNull();
    expect(canStep(NO_VISITS, -1)).toBe(false);
  });
});
