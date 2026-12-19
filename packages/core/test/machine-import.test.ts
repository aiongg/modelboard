import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newProjectId, newTaskId } from '@modelboard/shared';
import type { ProjectId, TaskId } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  makeMachineImportUseCases,
  parseSnapshot,
  SNAPSHOT_TABLES,
  snapshotLines,
} from '../src/index.ts';
import type { MachineSnapshot } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

let hubDb: TestDatabase;
let macDb: TestDatabase;
let hub: TestUseCases;
let mac: TestUseCases;

beforeEach(async () => {
  [hubDb, macDb] = await Promise.all([openTestDatabase(), openTestDatabase()]);
  hub = testUseCases(hubDb);
  mac = testUseCases(macDb);
});

afterEach(async () => {
  hub.cleanup();
  mac.cleanup();
  await Promise.all([hubDb.close(), macDb.close()]);
});

const open = async (
  t: TestUseCases,
  name: string,
  key: string,
  remote?: string,
): Promise<ProjectId> => {
  const path = join(t.home, name);
  mkdirSync(join(path, '.git'), { recursive: true });
  if (remote) writeFileSync(join(path, '.git', 'config'), `[remote "origin"]\n\turl = ${remote}\n`);
  const { project } = await t.useCases.projects.openProject({ id: newProjectId(), path });
  await t.useCases.projects.updateProject(project.id, { key });
  return project.id;
};

const create = async (
  t: TestUseCases,
  project: ProjectId,
  title: string,
  parentId?: TaskId,
  id = newTaskId(),
) => (await t.useCases.tasks.createTask(project, { id, title, parentId }, 'owner')).task;

/** What the machine's export route sends, read back as the hub reads the file. */
const exportOf = async (remotes: Record<string, string[]>): Promise<MachineSnapshot> => {
  const snapshot = await mac.deps.tx.run(async (r) => ({
    header: {
      type: 'header' as const,
      version: 1 as const,
      schema: await r.snapshot.schemaVersion(),
      outboxSeq: 7,
      counts: Object.fromEntries(
        await Promise.all(
          SNAPSHOT_TABLES.map(async (t) => [t.name, await r.snapshot.count(t.name)] as const),
        ),
      ),
    },
    rows: Object.fromEntries(
      await Promise.all(SNAPSHOT_TABLES.map(async (t) => [t.name, await r.snapshot.rows(t.name)])),
    ) as MachineSnapshot['rows'],
  }));
  snapshot.rows.projects = snapshot.rows.projects.map((row) => ({
    ...row,
    remotes: JSON.stringify(remotes[String(row['id'])] ?? []),
  }));
  return parseSnapshot(snapshotLines(snapshot));
};

const importer = () =>
  makeMachineImportUseCases(hub.deps, () => hub.useCases.projects.listProjects());

describe('import of a machine', () => {
  it('numbers a project that joins a hub repo from its counter and keeps the old key', async () => {
    const hubCg = await open(hub, 'cg', 'CG', 'git@github.com:o/cg.git');
    await create(hub, hubCg, 'one');
    await create(hub, hubCg, 'two');
    const hubThree = await create(hub, hubCg, 'three');

    const macCg = await open(mac, 'cg', 'CG', 'https://github.com/o/cg');
    await create(mac, macCg, 'one');
    await create(mac, macCg, 'two');
    const macThree = await create(mac, macCg, 'three');
    const macSub = await create(mac, macCg, 'three.1', macThree.id);
    const macLr = await open(mac, 'learn', 'LR');
    const lr = await create(mac, macLr, 'lr one');
    const hubLr = await open(hub, 'learn', 'LR');
    // A slot of the hub's board that pointed at a task on the Mac.
    await hubDb.db
      .insertInto('board_slots')
      .values({ slot_index: 0, kind: 'task', ref_id: macThree.id, machine_id: 'mac' })
      .execute();

    const snapshot = await exportOf({ [macCg]: ['github.com/o/cg'] });
    const result = await importer().importMachine('mac', snapshot);

    expect(result.outboxSeq).toBe(7);
    const [joined, own] = await Promise.all([
      hub.deps.repos.projects.findById(macCg),
      hub.deps.repos.projects.findById(macLr),
    ]);
    expect(joined).toMatchObject({ machineId: 'mac', numberingProjectId: hubCg, taskKey: 'CG' });
    expect(joined?.key).not.toBe('CG');
    expect(own).toMatchObject({ machineId: 'mac', numberingProjectId: null });
    expect(own?.key).not.toBe('LR');
    expect(own?.key).not.toBe(joined?.key);

    // The Mac's CG-3 becomes CG-6, and the old key finds it after the hub's own CG-3.
    const three = await hub.deps.repos.tasks.findById(macThree.id);
    expect(three).toMatchObject({ number: 4 + 2, path: '6', aliases: ['CG-3'] });
    expect((await hub.deps.repos.tasks.findById(macSub.id))?.path).toBe('6.1');
    expect((await hub.deps.repos.tasks.findById(macSub.id))?.aliases).toContain('CG-3.1');
    expect((await hub.deps.repos.tasks.findByKey('CG', '3')).map((t) => t.id)).toEqual([
      hubThree.id,
      macThree.id,
    ]);
    expect((await hub.deps.repos.tasks.findByKey('CG', '6')).map((t) => t.id)).toEqual([
      macThree.id,
    ]);

    // A project with its own numbering keeps its numbers under the new key.
    const kept = await hub.deps.repos.tasks.findById(lr.id);
    expect(kept).toMatchObject({ number: 1, path: '1', aliases: ['LR-1'] });
    expect(await hub.deps.repos.tasks.findByKey(own?.key ?? '', '1')).toHaveLength(1);
    expect((await hub.deps.repos.projects.findById(hubLr))?.machineId).toBeNull();

    expect(await hub.deps.repos.boardSlots.list()).toEqual([
      { index: 0, ref: { kind: 'task', id: macThree.id }, pinnedAt: null },
    ]);
    expect(
      await hubDb.db.selectFrom('board_slots').select('machine_id').executeTakeFirst(),
    ).toEqual({ machine_id: null });
    expect(await hub.deps.repos.machineOutbox.appliedSeq('mac')).toBe(7);
    // Search finds the imported task.
    expect((await hub.useCases.search.search('three.1')).map((h) => h.id)).toContain(macSub.id);
  });

  it('leaves nothing when it fails halfway, and a retry succeeds', async () => {
    const macCg = await open(mac, 'cg', 'CG');
    const macTask = await create(mac, macCg, 'one');
    const hubLr = await open(hub, 'learn', 'LR');
    await create(hub, hubLr, 'other content', undefined, macTask.id);
    const snapshot = await exportOf({});

    await expect(importer().importMachine('mac', snapshot)).rejects.toThrow(
      /other content|conflicts/,
    );
    expect(await hub.deps.repos.projects.findById(macCg)).toBeUndefined();

    await sql`delete from tasks where id = ${macTask.id}`.execute(hubDb.db);
    await importer().importMachine('mac', snapshot);
    expect((await hub.deps.repos.tasks.findById(macTask.id))?.title).toBe('one');
  });

  it('lets the same path be a project on two machines, and refuses a path the machine has twice', async () => {
    const macCg = await open(mac, 'cg', 'CG');
    const exported = await exportOf({});
    // The hub has the same folder as its own project.
    const path = join(hub.home, 'cg');
    mkdirSync(path, { recursive: true });
    const { project } = await hub.useCases.projects.openProject({ id: newProjectId(), path });
    const snapshot = {
      ...exported,
      rows: {
        ...exported.rows,
        projects: exported.rows.projects.map((p) => ({ ...p, path })),
      },
    };
    await importer().importMachine('mac', snapshot);
    expect((await hub.deps.repos.projects.findByPath('mac', path))?.id).toBe(macCg);
    expect((await hub.deps.repos.projects.findByPath(null, path))?.id).toBe(project.id);

    const other = {
      ...snapshot,
      rows: { ...snapshot.rows, projects: [{ ...snapshot.rows.projects[0], id: newProjectId() }] },
    };
    await expect(importer().importMachine('mac', other as MachineSnapshot)).rejects.toThrow(
      /another project/,
    );
  });

  it('names every stored column of the exported tables', async () => {
    for (const { name, columns } of SNAPSHOT_TABLES) {
      const { rows } = await sql<{ name: string }>`
        select name from pragma_table_xinfo(${name}) where hidden = 0
      `.execute(macDb.db);
      expect([...columns].sort(), name).toEqual(rows.map((r) => r.name).sort());
    }
  });
});
