import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newProjectId } from '@modelboard/shared';
import type { MachineId } from '@modelboard/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  makeUseCases,
  NO_GIT,
  NO_GITHUB,
  NO_TEXT_SEARCH,
  NodeFileSystem,
  projectIoDeps,
} from '../src/index.ts';
import type { GithubSource, IoPorts, UseCases } from '../src/index.ts';
import { openTestDatabase } from './database.ts';
import type { TestDatabase } from './database.ts';
import { testUseCases } from './use-cases.ts';
import type { TestUseCases } from './use-cases.ts';

const MAC = 'mac' as MachineId;
/** A second machine whose disk is the hub's: the same paths. */
const TWIN = 'twin' as MachineId;

let database: TestDatabase;
let t: TestUseCases;
let macHome: string;
let useCases: UseCases;
/** The folders `gh` ran in, by computer. */
let ghCwds: Record<string, string[]>;

const ports = (name: string, home: string): IoPorts => {
  const github: GithubSource = {
    ...NO_GITHUB,
    items: (_repo, _numbers, cwd) => {
      (ghCwds[name] ??= []).push(cwd);
      return Promise.resolve({ ok: true, items: [], fetchedAt: '2026-01-01T00:00:00.000Z' });
    },
  };
  return { fs: new NodeFileSystem(home), git: NO_GIT, github, textSearch: NO_TEXT_SEARCH };
};

beforeEach(async () => {
  database = await openTestDatabase();
  t = testUseCases(database);
  macHome = mkdtempSync(join(tmpdir(), 'modelboard-mac-'));
  mkdirSync(join(macHome, 'proj'));
  writeFileSync(join(t.home, 'proj', 'a.txt'), 'on the hub\n');
  writeFileSync(join(macHome, 'proj', 'a.txt'), 'on the mac\n');
  ghCwds = {};
  const sets = {
    hub: ports('hub', t.home),
    mac: ports('mac', macHome),
    twin: ports('twin', t.home),
  };
  useCases = makeUseCases({
    ...t.deps,
    ...projectIoDeps(t.deps.repos, (machineId) =>
      machineId === MAC ? sets.mac : machineId === TWIN ? sets.twin : sets.hub,
    ),
  });
});

afterEach(async () => {
  t.cleanup();
  rmSync(macHome, { recursive: true, force: true });
  await database.close();
});

describe('project I/O', () => {
  it("reads a machine's project through that machine's ports", async () => {
    const { project: hub } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    const { project: mac } = await useCases.projects.openProject(
      { id: newProjectId(), path: '~/proj' },
      MAC,
    );
    expect(hub.machineId).toBeNull();
    expect(mac).toMatchObject({ machineId: MAC, path: join(macHome, 'proj') });
    expect((await useCases.projects.getProject(mac.id)).machineId).toBe(MAC);

    expect((await useCases.files.read(hub.id, 'a.txt')).text).toBe('on the hub\n');
    expect((await useCases.files.read(mac.id, 'a.txt')).text).toBe('on the mac\n');
    await useCases.github.items(mac.id, 'o/r', [1]);
    expect(ghCwds).toEqual({ mac: [join(macHome, 'proj')] });
    expect((await useCases.fs.listDirs(undefined, MAC)).path).toBe(macHome);

    // Reopening finds the project of that machine.
    const again = await useCases.projects.openProject(
      { id: newProjectId(), path: join(macHome, 'proj') },
      MAC,
    );
    expect(again).toMatchObject({ created: false, project: { id: mac.id } });
  });

  it('keeps a path on another computer as a project of its own', async () => {
    const here = await useCases.projects.openProject({ id: newProjectId(), path: '~/proj' });
    const there = await useCases.projects.openProject({ id: newProjectId(), path: '~/proj' }, TWIN);
    expect(there.created).toBe(true);
    expect(there.project.id).not.toBe(here.project.id);
  });
});
