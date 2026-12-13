import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newAgentId, newItemId, newProjectId } from '@modelboard/shared';
import type { ProjectId } from '@modelboard/shared';
import type { TextSearch, TextSearchHit, TextSearchOptions } from '../src/index.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { textHead } from '../src/domain/file-content.ts';
import {
  createDatabase,
  createRepositories,
  kindHandler,
  KyselyTransactionRunner,
  makeBoardOperations,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_GITHUB,
  NO_TRANSCRIPTS,
  NO_GIT,
  NodeFileSystem,
  FILE_SEARCH_MAX_LINES,
  NotFoundError,
  PathNotAllowedError,
  RipgrepTextSearch,
  runMigrations,
  systemClock,
} from '../src/index.ts';

let home: string;
let outside: string;
let db: ReturnType<typeof createDatabase>['db'];

const deps = () => ({
  repos: createRepositories(db),
  tx: new KyselyTransactionRunner({ db, dialect: 'sqlite' }),
  clock: systemClock,
  events: { publish: () => undefined },
  boardEvents: { publishBoard: () => undefined },
  fs: new NodeFileSystem(home),
  accounts: { list: () => Promise.resolve([]), configDir: () => Promise.resolve('/x') },
  chatSearch: NO_CHAT_SEARCH,
  quota: NO_QUOTA,
  textSearch: NO_TEXT_SEARCH,
  github: NO_GITHUB,
  transcripts: NO_TRANSCRIPTS,
  git: NO_GIT,
});

const write = (path: string, content: string | Uint8Array): void => {
  writeFileSync(join(home, 'proj', path), content);
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'modelboard-files-'));
  outside = mkdtempSync(join(tmpdir(), 'modelboard-outside-'));
  const proj = join(home, 'proj');
  for (const dir of ['src', 'build', 'node_modules', 'target']) {
    mkdirSync(join(proj, dir), { recursive: true });
  }
  execFileSync('git', ['init', '-q'], { cwd: proj });
  write('.gitignore', 'build/\n*.log\n');
  write('debug.log', 'noise');
  write('README.md', '# Proj\n');
  write('src/main.ts', 'export const a = 1;\n');
  write('data.bin', new Uint8Array([0x50, 0x4b, 0x00, 0x01]));
  writeFileSync(join(home, 'secret.txt'), 'secret');
  writeFileSync(join(outside, 'far.txt'), 'far');
  symlinkSync(join(home, 'secret.txt'), join(proj, 'secret-link'));
  symlinkSync(outside, join(proj, 'outside-link'));
  symlinkSync(join(proj, 'src'), join(proj, 'src-link'));
  db = createDatabase({ dialect: 'sqlite', path: ':memory:' }).db;
});

afterEach(async () => {
  await db.destroy();
  rmSync(home, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const openProj = async (
  textSearch: TextSearch = NO_TEXT_SEARCH,
): Promise<{
  id: ProjectId;
  useCases: ReturnType<typeof makeUseCases>;
}> => {
  await runMigrations({ db, dialect: 'sqlite' });
  const useCases = makeUseCases({ ...deps(), textSearch });
  const { project } = await useCases.projects.openProject({
    id: newProjectId(),
    path: '~/proj',
  });
  return { id: project.id, useCases };
};

describe('project files', () => {
  it('lists folders first, without .git, dependency folders, ignored or escaping entries', async () => {
    const { id, useCases } = await openProj();
    const entries = await useCases.files.list(id, '');
    expect(entries.map((e) => `${e.kind}:${e.name}`)).toEqual([
      'dir:src',
      'dir:src-link',
      'file:.gitignore',
      'file:data.bin',
      'file:README.md',
    ]);
    expect(entries.find((e) => e.name === 'README.md')?.size).toBe(7);
  });

  it('lists every file for quick open: tracked and untracked, not ignored', async () => {
    const { id, useCases } = await openProj();
    execFileSync('git', ['add', 'README.md'], { cwd: join(home, 'proj') });
    write('build/out.js', 'ignored');
    write('src/new.ts', 'untracked');
    const all = await useCases.files.all(id);
    expect(all.truncated).toBe(false);
    expect([...all.paths].sort()).toEqual(
      ['.gitignore', 'README.md', 'data.bin', 'src/main.ts', 'src/new.ts'].sort(),
    );
  });

  it('walks folders that are not git repositories, and flags a cut list', async () => {
    const fs = new NodeFileSystem(home);
    const plain = join(home, 'plain');
    mkdirSync(join(plain, 'node_modules'), { recursive: true });
    mkdirSync(join(plain, 'sub'), { recursive: true });
    writeFileSync(join(plain, 'node_modules', 'x.js'), '');
    writeFileSync(join(plain, 'a.txt'), '');
    writeFileSync(join(plain, 'sub', 'b.txt'), '');
    writeFileSync(join(plain, 'sub', 'c.txt'), '');
    expect(await fs.listAll(plain, 10)).toEqual({
      paths: ['a.txt', 'sub/b.txt', 'sub/c.txt'],
      truncated: false,
    });
    const cut = await fs.listAll(plain, 2);
    expect(cut.paths).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    const proj = await fs.listAll(join(home, 'proj'), 2);
    expect(proj.paths).toHaveLength(2);
    expect(proj.truncated).toBe(true);
  });

  it('keeps every path inside the project folder', async () => {
    const { id, useCases } = await openProj();
    for (const path of ['../secret.txt', '/etc/passwd', 'secret-link', 'outside-link/far.txt']) {
      await expect(useCases.files.read(id, path)).rejects.toBeInstanceOf(PathNotAllowedError);
    }
    await expect(useCases.files.list(id, 'outside-link')).rejects.toBeInstanceOf(
      PathNotAllowedError,
    );
    await expect(useCases.files.read(id, 'missing.ts')).rejects.toBeInstanceOf(NotFoundError);
    expect(await useCases.files.read(id, 'src-link/main.ts')).toMatchObject({
      kind: 'text',
      language: 'typescript',
      text: 'export const a = 1;\n',
    });
  });

  it('tells text from binaries, images and PDFs', async () => {
    const { id, useCases } = await openProj();
    expect(await useCases.files.read(id, 'data.bin')).toEqual(
      expect.objectContaining({ kind: 'binary', size: 4 }),
    );
    expect((await useCases.files.read(id, 'data.bin')).text).toBeUndefined();
    write('shot.png', 'not really a png');
    expect(await useCases.files.read(id, 'shot.png')).toMatchObject({ kind: 'image' });
    expect(await useCases.files.raw(id, 'shot.png')).toMatchObject({ type: 'image/png' });
    await expect(useCases.files.raw(id, 'README.md')).rejects.toThrow('not an image');
  });

  it('cuts text at whole lines', () => {
    const bytes = new TextEncoder().encode('one\ntwo\nthree\n');
    expect(textHead(bytes, bytes.length, 100)).toEqual({
      text: 'one\ntwo\nthree\n',
      truncated: false,
    });
    expect(textHead(bytes, bytes.length, 10)).toEqual({ text: 'one\ntwo\n', truncated: true });
    expect(textHead(bytes, bytes.length, 100, 1)).toEqual({ text: 'one\n', truncated: true });
    expect(textHead(bytes, 1000, 100)).toMatchObject({ truncated: true });
  });

  it('lets an agent show a file and read it', async () => {
    const { id, useCases } = await openProj();
    const { agent } = await useCases.agents.createAgent(id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    const board = makeBoardOperations(deps(), { quietMs: 0 });
    const created = await board.create(agent.id, {
      kind: 'file',
      data: { path: join(home, 'proj', 'src', 'main.ts'), line: 1 },
    });
    // The `windowSize` setting's default, medium, plus the sidebar.
    expect(created.rect).toMatchObject({ width: 24 * 24 + 240, height: 32 * 24 });
    const read = await board.read(agent.id, created.itemId);
    expect(read.content).toEqual({
      path: 'src/main.ts',
      line: 1,
      content: 'src/main.ts\n\nexport const a = 1;\n',
    });
    await expect(
      board.create(agent.id, { kind: 'file', data: { path: '/etc/passwd' } }),
    ).rejects.toThrow('not inside the project folder');
    const updated = await board.update(agent.id, created.itemId, {
      version: read.version,
      data: { path: './src/', line: null },
    });
    expect((await board.read(agent.id, updated.itemId)).content).toEqual({
      path: 'src',
      line: null,
      content: 'src/ (folder)\nmain.ts',
    });
  });
});

describe('text search', () => {
  const hit = (path: string, line = 1): TextSearchHit => ({
    path,
    line,
    text: '    const needle = 1;',
    ranges: [[10, 16]],
  });

  it('keeps results inside the project folder, capped, with clipped lines', async () => {
    let asked: TextSearchOptions | undefined;
    const fake: TextSearch = {
      search: (_root, _query, options) => {
        asked = options;
        const many = Array.from({ length: 250 }, (_, i) => hit('src/a.ts', i + 1));
        return Promise.resolve({
          hits: [hit('../secret.txt'), hit('/etc/passwd'), hit(''), hit('a/../../b'), ...many],
          truncated: false,
        });
      },
    };
    const { id, useCases } = await openProj(fake);
    const result = await useCases.files.search(id, 'needle', false);
    expect(asked).toMatchObject({ caseSensitive: false, maxLines: FILE_SEARCH_MAX_LINES });
    expect(result.truncated).toBe(true);
    expect(result.matches).toHaveLength(FILE_SEARCH_MAX_LINES);
    expect(result.matches.every((m) => m.path === 'src/a.ts')).toBe(true);
    expect(result.matches[0]).toEqual({
      path: 'src/a.ts',
      line: 1,
      text: 'const needle = 1;',
      ranges: [[6, 12]],
    });
  });

  it.skipIf(spawnSync('rg', ['--version']).error !== undefined)(
    'searches with ripgrep, skipping ignored files, with ranges in UTF-16 units',
    async () => {
      write('src/accents.ts', '// é needle Needle\n');
      write('build/out.js', 'needle');
      write('debug.log', 'needle');
      const { id, useCases } = await openProj(new RipgrepTextSearch());
      const found = await useCases.files.search(id, 'needle', false);
      expect(found).toEqual({
        matches: [
          {
            path: 'src/accents.ts',
            line: 1,
            text: '// é needle Needle',
            ranges: [
              [5, 11],
              [12, 18],
            ],
          },
        ],
        truncated: false,
      });
      const exact = await useCases.files.search(id, 'Needle', true);
      expect(exact.matches[0]?.ranges).toEqual([[12, 18]]);
      expect((await useCases.files.search(id, '-e', false)).matches).toEqual([]);
    },
  );
});

describe('file selection', () => {
  const ctx = () => ({
    repos: createRepositories(db),
    transcripts: NO_TRANSCRIPTS,
    fs: new NodeFileSystem(home),
    github: NO_GITHUB,
    git: NO_GIT,
    projectPath: join(home, 'proj'),
  });
  const item = (data: object) =>
    ({ id: newItemId(), kind: 'file', data }) as unknown as Parameters<
      ReturnType<typeof kindHandler>['title']
    >[0];

  it('snapshots only the selected lines, numbered, and titles the chip with the range', async () => {
    write('sel.ts', 'a\nb\nc\nd\ne\n');
    const handler = kindHandler('file');
    const selected = item({ path: 'sel.ts', selection: { from: 2, to: 4 } });
    const text = await handler.attachmentText(selected, ctx());
    expect(text).toBe(
      'sel.ts:2-4\n\n2  b\n3  c\n4  d\n\n[Selected lines only; the whole file is at sel.ts]',
    );
    expect(handler.title(selected, { agents: new Map() })).toBe('sel.ts:2-4');
    const plain = item({ path: 'sel.ts' });
    expect(await handler.attachmentText(plain, ctx())).toBe('sel.ts\n\na\nb\nc\nd\ne\n');
    expect(handler.title(plain, { agents: new Map() })).toBe('sel.ts');
  });
});
