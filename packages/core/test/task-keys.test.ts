import { newProjectId, newTaskId, SUBTASK_NUMBER_BASE, taskKey } from '@modelboard/shared';
import type { ProjectId, Task, TaskId } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/index.ts';
import type { UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let database: TestDatabase;
let t: TestUseCases;
let useCases: UseCases;
let projectId: ProjectId;
let pk: string;
const key = (task: Task): string => taskKey(pk, task);

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  useCases = t.useCases;
  const { project } = await useCases.projects.openProject({
    id: newProjectId(),
    path: `${t.home}/proj`,
  });
  projectId = project.id;
  pk = project.key;
});

afterEach(async () => {
  t.cleanup();
  await database.close();
});

const create = async (title: string, parentId?: TaskId): Promise<Task> =>
  (await useCases.tasks.createTask(projectId, { id: newTaskId(), title, parentId }, 'owner')).task;

const current = async (task: Task): Promise<Task> => (await useCases.tasks.getTask(task.id)).task;

const searchIds = async (query: string): Promise<string[]> =>
  (await useCases.search.search(query, projectId)).map((h) => h.id);

describe('sub-task keys', () => {
  it('number sub-tasks under their parent at every depth, apart from the project counter', async () => {
    const top = await create('Top');
    const a = await create('A', top.id);
    const b = await create('B', top.id);
    const deep = await create('Deep', b.id);
    const next = await create('Next top');
    expect([top, a, b, deep, next].map(key)).toEqual(
      ['1', '1.1', '1.2', '1.2.1', '2'].map((path) => `${pk}-${path}`),
    );
    expect(a.number).toBeGreaterThanOrEqual(SUBTASK_NUMBER_BASE);
    expect(new Set([a, b, deep].map((x) => x.number)).size).toBe(3);
  });

  it('gives a moved sub-task and its sub-tasks new keys, the old ones aliases that still find them', async () => {
    const one = await create('One');
    const two = await create('Two');
    const child = await create('Child', one.id);
    const grandchild = await create('Grandchild', child.id);
    await create('Two’s own', two.id);
    const [oldChild, oldGrandchild] = [key(child), key(grandchild)];

    const moved = await useCases.tasks.updateTask(child.id, { parentId: two.id }, 'owner');
    const below = await current(grandchild);
    expect(key(moved)).toBe(`${key(two)}.2`);
    expect(key(below)).toBe(`${key(two)}.2.1`);
    expect(moved.aliases).toEqual([oldChild]);
    expect(below.aliases).toEqual([oldGrandchild]);
    expect(moved.number).toBe(child.number);
    expect((await searchIds(oldChild))[0]).toBe(child.id);
    expect((await searchIds(key(moved)))[0]).toBe(child.id);

    // A new sub-task of the old parent never takes the number the moved one had.
    expect(key(await create('Later', one.id))).toBe(`${key(one)}.2`);

    // To the top level: the project's next number.
    const top = await useCases.tasks.updateTask(child.id, { parentId: null }, 'owner');
    expect(key(top)).toBe(`${pk}-3`);
    expect(top.aliases).toEqual([key(moved), oldChild]);
    expect(key(await current(grandchild))).toBe(`${key(top)}.1`);
    expect((await searchIds(oldGrandchild))[0]).toBe(grandchild.id);
  });

  it('migration 0019 numbers existing sub-tasks per parent in creation order', async () => {
    const db = await openTestDatabase('sqlite', { migrate: false });
    try {
      await runMigrations(db, '0018_task_chats');
      const project = newProjectId();
      const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;
      await sql`
        insert into projects (id, path, open, tab_index, created_at, last_opened_at, key, color,
          next_task_number)
        values (${project}, '/srv/p', 1, 0, ${at(0)}, ${at(0)}, 'MD', 'blue', 8)
      `.execute(db.db);
      const ids = new Map<number, string>();
      // number → parent number, minute created.
      const rows: [number, number | null, number][] = [
        [1, null, 1],
        [2, 1, 4],
        [3, 1, 2],
        [4, 3, 5],
        [5, null, 6],
        [6, 1, 3],
        [7, 5, 7],
      ];
      for (const [number, parent, minute] of rows) {
        const id = newTaskId();
        ids.set(number, id);
        await sql`
          insert into tasks (id, project_id, number, parent_id, requester_id, rank, title, state,
            lifecycle, start_when_ready, owner_review, priority, starred, created_by, aliases,
            labels, plugin_data, close_evidence, created_at, updated_at)
          values (${id}, ${project}, ${number}, ${parent === null ? null : ids.get(parent)}, null,
            ${number}, ${`Task ${String(number)}`}, '', 'open', 0, 0, null, 0, 'owner',
            ${number === 2 ? '["OLD-9"]' : '[]'}, '[]', '{}', '[]', ${at(minute)}, ${at(minute)})
        `.execute(db.db);
        await sql`
          insert into search_docs (kind, id, project_id, task_id, title, body)
          values ('task', ${id}, ${project}, ${id}, 'x', ${`MD-${String(number)} `})
        `.execute(db.db);
      }
      await runMigrations(db);

      const { rows: after } = await sql<{
        number: number;
        path: string;
        aliases: string;
        next_child_number: number;
      }>`select number, path, aliases, next_child_number from tasks order by number`.execute(db.db);
      expect(after.map((r) => [r.number, r.path, JSON.parse(r.aliases) as unknown])).toEqual([
        [1, '1', []],
        [2, '1.3', ['OLD-9', 'MD-2']],
        [3, '1.1', ['MD-3']],
        [4, '1.1.1', ['MD-4']],
        [5, '5', []],
        [6, '1.2', ['MD-6']],
        [7, '5.1', ['MD-7']],
      ]);
      expect(after.map((r) => r.next_child_number)).toEqual([4, 1, 2, 1, 2, 1, 1]);
      const { rows: docs } = await sql<{ body: string }>`
        select body from search_docs where id = ${ids.get(4) ?? ''}
      `.execute(db.db);
      expect(docs[0]?.body).toContain('MD-1.1.1 MD-4');
      const { rows: counters } = await sql<{
        next_task_number: number;
        next_subtask_number: number;
      }>`
        select next_task_number, next_subtask_number from projects
      `.execute(db.db);
      expect(counters).toEqual([{ next_task_number: 8, next_subtask_number: SUBTASK_NUMBER_BASE }]);
    } finally {
      await db.close();
    }
  });
});
