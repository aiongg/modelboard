import { describe, expect, it } from 'vitest';
import type { ProjectId, Timestamp } from './index.ts';
import {
  deriveProjectKey,
  groupProjects,
  normalizeRemote,
  pickProjectColor,
  Project,
  PROJECT_COLORS,
} from './project.ts';

describe('deriveProjectKey', () => {
  it('takes the initials of a name of several words', () => {
    expect(deriveProjectKey('/home/u/sushi-stt', [])).toBe('SS');
    expect(deriveProjectKey('/home/u/colorNames', [])).toBe('CN');
    expect(deriveProjectKey('/home/u/a_b_c_d_e', [])).toBe('ABCD');
  });

  it('takes the first letter and next consonant of one word', () => {
    expect(deriveProjectKey('/home/u/learn/', [])).toBe('LR');
  });

  it('finds another key when the best is taken', () => {
    const key = deriveProjectKey('/home/u/sushi-stt', ['SS']);
    expect(key).not.toBe('SS');
    expect(key).toMatch(/^S[A-Z]{1,3}$/);
  });

  it('always finds a 2–4 letter key, even for a name without letters', () => {
    expect(deriveProjectKey('/home/u/2024', [])).toMatch(/^[A-Z]{2,4}$/);
    const taken = ['PA', 'PB', 'PC'];
    expect(taken).not.toContain(deriveProjectKey('/x/1', taken));
  });
});

describe('pickProjectColor', () => {
  it('picks the colour fewest projects have', () => {
    expect(pickProjectColor([])).toBe('red');
    expect(pickProjectColor(['red', 'orange'])).toBe('yellow');
  });
});

describe('Project', () => {
  it('reads a project from an earlier release, without key or colour', () => {
    const project = Project.parse({
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      path: '/srv/sushi-stt',
      open: true,
      tabIndex: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(project.key).toBe('SS');
    expect(PROJECT_COLORS).toContain(project.color);
  });

  it('reads a colour from a later release as the colour derived from its path', () => {
    const base = {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      path: '/srv/sushi-stt',
      key: 'SS',
      open: true,
      tabIndex: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
    };
    const derived = Project.parse(base).color;
    expect(Project.parse({ ...base, color: 'chartreuse' }).color).toBe(derived);
    expect(Project.parse({ ...base, color: 'rose' }).color).toBe('rose');
  });
});

describe('normalizeRemote', () => {
  it('gives one form for every spelling of a repository', () => {
    for (const url of [
      'git@github.com:Org/Repo.git',
      'https://user@github.com/org/repo/',
      'ssh://git@github.com:22/org/repo.git',
      'HTTPS://GitHub.com/org/repo.git',
    ]) {
      expect(normalizeRemote(url)).toBe('github.com/org/repo');
    }
  });

  it('tells forks and other hosts apart, and rejects local paths', () => {
    expect(normalizeRemote('git@github.com:me/repo.git')).not.toBe('github.com/org/repo');
    expect(normalizeRemote('/srv/git/repo.git')).toBeNull();
    expect(normalizeRemote('')).toBeNull();
  });
});

describe('groupProjects', () => {
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}` as ProjectId;
  const project = (n: number, remotes: string[]) => ({
    id: id(n),
    remotes,
    createdAt: `2026-01-0${String(n)}T00:00:00.000Z` as Timestamp,
  });
  const upstream = 'github.com/org/repo';
  const fork = 'github.com/me/repo';

  it('joins folders that share a remote, through a chain, and leaves one without alone', () => {
    const groups = groupProjects(
      [project(1, [upstream]), project(2, [upstream, fork]), project(3, [fork]), project(4, [])],
      {},
    );
    expect(groups.get(id(3))?.members).toEqual([id(1), id(2), id(3)]);
    expect(groups.get(id(4))?.members).toEqual([id(4)]);
  });

  it('prefers the given project, else the oldest, as primary', () => {
    const list = [project(1, [upstream]), project(2, [upstream])];
    expect(groupProjects(list, {}).get(id(2))?.primary).toBe(id(1));
    expect(groupProjects(list, {}, new Set([id(2)])).get(id(1))?.primary).toBe(id(2));
  });

  it('combines by hand into the target, and separate undoes the automatic group', () => {
    const list = [project(1, []), project(2, []), project(3, [upstream]), project(4, [upstream])];
    const combined = groupProjects(list, { [id(1)]: id(2) });
    expect(combined.get(id(1))?.primary).toBe(id(2));
    expect(combined.get(id(2))?.members).toEqual([id(2), id(1)]);
    const apart = groupProjects(list, { [id(4)]: 'separate' });
    expect(apart.get(id(4))?.members).toEqual([id(4)]);
    expect(apart.get(id(3))?.members).toEqual([id(3)]);
  });

  it('ignores a link to an unknown project', () => {
    const groups = groupProjects([project(1, [])], { [id(1)]: id(9) });
    expect(groups.get(id(1))?.members).toEqual([id(1)]);
  });
});
