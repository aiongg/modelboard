import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newAgentId, newItemId, newProjectId } from '@modelboard/shared';
import type { EntryId, Timestamp } from '@modelboard/shared';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createRepositories,
  KyselyTransactionRunner,
  makeUseCases,
  NO_CHAT_SEARCH,
  NO_GIT,
  NO_GITHUB,
  NO_QUOTA,
  NO_TEXT_SEARCH,
  NO_TRANSCRIPTS,
  NodeFileSystem,
  systemClock,
} from '../src/index.ts';
import type { DatabaseDialect } from '../src/index.ts';
import { openTestDatabase, testDialects } from './database.ts';
import type { TestDatabase } from './database.ts';

const open: TestDatabase[] = [];
const homes: string[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const database = async (dialect: DatabaseDialect): Promise<TestDatabase> => {
  const d = await openTestDatabase(dialect);
  open.push(d);
  return d;
};

/** Table → column → nullable, without Kysely's own tables. */
type Shape = Record<string, Record<string, boolean>>;

const shapeOf = async ({ db, dialect }: TestDatabase): Promise<Shape> => {
  const shape: Shape = {};
  if (dialect === 'sqlite') {
    const { rows: tables } = await sql<{ name: string }>`
      select name from sqlite_master
      where type = 'table' and name not like 'sqlite_%' and name not like 'kysely_%'
    `.execute(db);
    for (const { name } of tables) {
      // `xinfo` lists generated columns too, as information_schema does on PostgreSQL.
      const { rows } = await sql<{ name: string; notnull: number; pk: number }>`
        select name, "notnull", pk from pragma_table_xinfo(${name})
      `.execute(db);
      // SQLite lets a text primary key hold null unless declared NOT NULL; PostgreSQL never does.
      shape[name] = Object.fromEntries(rows.map((c) => [c.name, c.notnull === 0 && c.pk === 0]));
    }
    return shape;
  }
  const { rows } = await sql<{ table_name: string; column_name: string; is_nullable: string }>`
    select c.table_name, c.column_name, c.is_nullable
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = current_schema() and t.table_type = 'BASE TABLE'
      and c.table_name not like 'kysely_%'
  `.execute(db);
  for (const c of rows) (shape[c.table_name] ??= {})[c.column_name] = c.is_nullable === 'YES';
  return shape;
};

const sorted = (shape: Shape) =>
  Object.fromEntries(
    Object.keys(shape)
      .sort()
      .map((t) => [t, Object.fromEntries(Object.entries(shape[t] ?? {}).sort())]),
  );

describe.skipIf(!testDialects.includes('postgres'))('migrations', () => {
  it('end in the same tables, columns and nullability on SQLite and PostgreSQL', async () => {
    const [lite, postgres] = await Promise.all([database('sqlite'), database('postgres')]);
    const expected = sorted(await shapeOf(lite));
    expect(Object.keys(expected)).toContain('agent_marks');
    expect(sorted(await shapeOf(postgres))).toEqual(expected);
  });
});

describe.each(testDialects)('repositories on %s', (dialect) => {
  it('store and read back numbers, flags, upserts and sequences', async () => {
    const opened = await database(dialect);
    const { db } = opened;
    const home = mkdtempSync(join(tmpdir(), 'modelboard-dialect-'));
    homes.push(home);
    mkdirSync(join(home, 'proj'));
    const repos = createRepositories(db);
    const useCases = makeUseCases({
      repos,
      tx: new KyselyTransactionRunner(opened),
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

    const { project } = await useCases.projects.openProject({
      id: newProjectId(),
      path: '~/proj',
    });
    expect(await repos.projects.findById(project.id)).toMatchObject({
      open: true,
      tabIndex: 0,
    });

    const { board } = await useCases.projects.getBoardSnapshot(project.id);
    const noteId = newItemId();
    await useCases.items.createItem(board.id, { id: noteId, kind: 'note', x: 5.25, y: -3.5 });
    await useCases.items.updateItem(noteId, { data: { text: 'hi' } });
    expect((await repos.items.findById(noteId))?.item).toMatchObject({
      x: 5.25,
      y: -3.5,
      z: 1,
      data: { text: 'hi' },
    });
    expect(await repos.items.maxZ(board.id)).toBe(1);

    await useCases.settings.updateSettings({ windowSize: 'small' });
    await useCases.settings.updateSettings({ windowSize: 'large' });
    expect((await useCases.settings.getSettings()).windowSize).toBe('large');

    const { agent } = await useCases.agents.createAgent(project.id, {
      agentId: newAgentId(),
      itemId: newItemId(),
      x: 0,
      y: 0,
    });
    const usage = {
      inputTokens: 3_000_000_000,
      outputTokens: 7,
      cacheReadTokens: 2 ** 40,
      cacheWriteTokens: 0,
      costUsd: 12.345678,
    };
    const at = new Date().toISOString() as Timestamp;
    await repos.agents.updateRuntime(
      agent.id,
      { ...agent, usage, context: { usedTokens: 150_000, maxTokens: 200_000 } },
      at,
    );
    expect(await repos.agents.findById(agent.id)).toMatchObject({
      usage,
      context: { usedTokens: 150_000, maxTokens: 200_000 },
    });

    const first = await repos.sessions.upsert(agent.id, 's-1', at);
    expect(await repos.sessions.upsert(agent.id, 's-1', at)).toEqual(first);
    expect((await repos.sessions.upsert(agent.id, 's-2', at, '/cfg')).ordinal).toBe(2);

    const mark = (id: string) => ({
      id: id as EntryId,
      agentId: agent.id,
      kind: 'notice' as const,
      sessionOrdinal: 1,
      afterEntryId: null,
      claudeUuid: null,
      blockIndex: null,
      data: { text: id },
      createdAt: at,
    });
    expect((await repos.marks.insert(mark('m-1'))).seq).toBe(1);
    expect((await repos.marks.insert(mark('m-2'))).seq).toBe(2);

    const { rows } = await sql<{ n: number }>`select count(*) as n from agent_marks`.execute(db);
    expect(rows[0]?.n).toBe(2);
  });
});

describe.each(testDialects)('migration 0011 on %s', (dialect) => {
  it('keeps the names workers on earlier releases read', async () => {
    const { db } = await database(dialect);
    const id = newProjectId();
    const now = '2026-01-01T00:00:00.000Z';
    await sql`
      insert into projects (id, path, open, tab_index, created_at, last_opened_at)
      values (${id}, '/srv/app', 1, 0, ${now}, ${now})
    `.execute(db);
    await sql`
      insert into boards (id, project_id, created_at, updated_at)
      values (${newItemId()}, ${id}, ${now}, ${now})
    `.execute(db);

    const boards = await sql<{ workspace_id: string }>`
      select workspace_id from boards where workspace_id = ${id}
    `.execute(db);
    expect(boards.rows).toEqual([{ workspace_id: id }]);
    const listed = await sql<{ path: string }>`select path from workspaces`.execute(db);
    expect(listed.rows).toEqual([{ path: '/srv/app' }]);
    await sql`select workspace_id from agents`.execute(db);
  });
});
