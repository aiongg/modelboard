import type { ProjectId, TaskId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { taskPath } from '../lib/routing/routes.ts';
import { upLink } from './taskUp.ts';

const project = 'p-1' as ProjectId;
const lead = 't-40' as TaskId;
const sub = 't-40-33' as TaskId;
const tasks = new Map([
  [lead, { projectId: project, number: 40, path: '40', title: 'Lead: tasks redesign' }],
  [sub, { projectId: project, number: 0, path: '40.33', title: 'Sub-task header' }],
]);
const taskOf = (id: TaskId) => tasks.get(id);
const keyOf = (id: ProjectId) => (id === project ? 'MB' : undefined);

describe('upLink', () => {
  it('leads a sub-task, and a sub-sub-task, to its direct parent, named', () => {
    expect(upLink(lead, taskOf, keyOf)).toEqual({
      path: taskPath(lead),
      label: 'Up to MB-40: Lead: tasks redesign',
    });
    expect(upLink(sub, taskOf, keyOf)).toEqual({
      path: taskPath(sub),
      label: 'Up to MB-40.33: Sub-task header',
    });
  });

  it('still leads to a parent not known here, and not up from a top-level task', () => {
    const gone = 't-9' as TaskId;
    expect(upLink(gone, taskOf, keyOf)).toEqual({
      path: taskPath(gone),
      label: 'Up to the parent task',
    });
    expect(upLink(null, taskOf, keyOf)).toBeNull();
  });
});
