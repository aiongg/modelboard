import { newFolderId, newProjectId } from '@modelboard/shared';
import type { BoardEvent } from '@modelboard/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { makeProjectFolderUseCases } from '../src/index.ts';
import { openTestDatabase, testDialects } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';

let database: TestDatabase;
let cleanup = (): void => undefined;

afterEach(async () => {
  cleanup();
  await database.close();
});

describe.each(testDialects)('project folders (%s)', (dialect) => {
  it('keeps folders and placements, moves contents up on delete, and repeats safely', async () => {
    database = await openTestDatabase(dialect);
    const t = testUseCases(database);
    cleanup = () => {
      t.cleanup();
    };
    const events: BoardEvent[] = [];
    const folders = makeProjectFolderUseCases({
      ...t.deps,
      events: { publishBoard: (e) => void events.push(e) },
    });
    const [outer, inner] = [newFolderId(), newFolderId()];
    const project = newProjectId();
    const ops = [
      { kind: 'create', folder: { id: outer, name: 'Work', parentId: null, position: 1 } },
      { kind: 'create', folder: { id: inner, name: 'Apps', parentId: outer, position: 1 } },
      { kind: 'move', node: { kind: 'project', id: project }, parentId: inner, position: 1 },
    ] as const;
    for (const op of ops) await folders.apply(op);
    expect(events).toHaveLength(3);
    let tree = await folders.getTree();
    expect(tree.folders.map((f) => f.name).sort()).toEqual(['Apps', 'Work']);
    expect(tree.entries).toEqual([{ projectId: project, folderId: inner, position: 1 }]);

    // The same ops again change nothing and publish nothing.
    for (const op of ops) await folders.apply(op);
    expect(events).toHaveLength(3);

    tree = await folders.apply({
      kind: 'move',
      node: { kind: 'project', id: project },
      parentId: null,
      position: 2,
    });
    expect(tree.entries[0]?.folderId).toBeNull();
    await folders.apply({
      kind: 'move',
      node: { kind: 'project', id: project },
      parentId: inner,
      position: 1,
    });

    tree = await folders.apply({ kind: 'delete', folderId: outer });
    expect(tree.folders.map((f) => [f.id, f.parentId])).toEqual([[inner, null]]);
    expect(tree.entries[0]?.folderId).toBe(inner);
    const before = events.length;
    await folders.apply({ kind: 'delete', folderId: outer });
    expect(events).toHaveLength(before);

    tree = await folders.apply({
      kind: 'restore',
      folder: { id: outer, name: 'Work', parentId: null, position: 1 },
      children: [{ node: { kind: 'folder', id: inner }, position: 1 }],
    });
    expect(tree.folders.find((f) => f.id === inner)?.parentId).toBe(outer);
    expect(tree.folders).toHaveLength(2);
  });
});
