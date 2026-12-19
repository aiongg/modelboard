import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkMigrations, createDatabase, runMigrations } from '../src/index.ts';
import type { AppDatabase } from '../src/index.ts';

let dir: string;
const opened: AppDatabase[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-migrate-'));
});

afterEach(async () => {
  for (const database of opened.splice(0)) await database.db.destroy();
  rmSync(dir, { recursive: true, force: true });
});

const open = (path: string): AppDatabase => {
  const database = createDatabase({ dialect: 'sqlite', path });
  opened.push(database);
  return database;
};

/** A project with a recently active agent and its window, as 0012 leaves them. */
const seed = async (database: AppDatabase): Promise<void> => {
  const db = database.db as never;
  const at = new Date(Date.now() - 60_000).toISOString();
  const project = randomUUID();
  const board = randomUUID();
  const agent = randomUUID();
  await sql`
    insert into projects (id, path, open, tab_index, created_at, last_opened_at, key, color)
    values (${project}, '/srv/al', 1, null, ${at}, ${at}, 'AL', 'blue')
  `.execute(db);
  await sql`
    insert into boards (id, project_id, created_at, updated_at)
    values (${board}, ${project}, ${at}, ${at})
  `.execute(db);
  await sql`
    insert into agents (id, project_id, title, model, effort, account, parent_agent_id,
      claude_session_id, status, last_activity_at, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, cost_usd, created_at, updated_at, pending_pickup)
    values (${agent}, ${project}, 'Build parser', 'opus', 'high', null, null, null, 'idle', ${at},
      0, 50000, 0, 0, 0, ${at}, ${at}, null)
  `.execute(db);
  for (let seq = 0; seq < 6; seq++) {
    const [kind, data] =
      seq % 2 === 0 ? ['user_message', { text: 'more', source: 'user' }] : ['turn_result', {}];
    await sql`
      insert into agent_marks (id, agent_id, seq, kind, data, created_at)
      values (${randomUUID()}, ${agent}, ${seq}, ${kind}, ${JSON.stringify(data)}, ${at})
    `.execute(db);
  }
  await sql`
    insert into board_items (id, board_id, kind, x, y, width, height, z, data, created_at,
      updated_at, agent_id)
    values (${randomUUID()}, ${board}, 'agent', 0, 0, 400, 300, 0,
      ${JSON.stringify({ agentId: agent })}, ${at}, ${at}, ${agent})
  `.execute(db);
};

describe('SQLite migrations', () => {
  it('run once when two processes start on one file together', async () => {
    const path = join(dir, 'board.db');
    const first = open(path);
    await runMigrations(first, '0012_tasks');
    await seed(first);

    const second = open(path);
    await Promise.all([runMigrations(first), runMigrations(second)]);

    const { rows: tasks } = await sql<{ n: number }>`select count(*) as n from tasks`.execute(
      first.db,
    );
    expect(tasks[0]?.n).toBe(1);
    const { rows: applied } = await sql<{ name: string }>`
      select name from kysely_migration
    `.execute(first.db);
    expect(new Set(applied.map((r) => r.name)).size).toBe(applied.length);
    const { rows: busy } = await sql<{ timeout: number }>`pragma busy_timeout`.execute(second.db);
    expect(busy[0]?.timeout).toBe(5000);
  });

  it('leave nothing behind when a run fails', async () => {
    const path = join(dir, 'board.db');
    const database = open(path);
    await runMigrations(database, '0012_tasks');
    // 0014 creates this table; with it already there the run fails after 0013 converted.
    await sql`create table push_subscriptions (id text)`.execute(database.db);
    await seed(database);
    await expect(runMigrations(database)).rejects.toThrow();
    const { rows } = await sql<{ n: number }>`select count(*) as n from tasks`.execute(database.db);
    expect(rows[0]?.n).toBe(0);
    const { rows: last } = await sql<{ name: string }>`
      select max(name) as name from kysely_migration
    `.execute(database.db);
    expect(last[0]?.name).toBe('0012_tasks');
  });

  it('check on a copy, which they leave behind neither on success nor on failure', async () => {
    const path = join(dir, 'board.db');
    const database = open(path);
    await runMigrations(database, '0012_tasks');
    await seed(database);
    const applied = async (): Promise<number> =>
      (await sql<{ n: number }>`select count(*) as n from kysely_migration`.execute(database.db))
        .rows[0]?.n ?? -1;
    const before = await applied();

    await checkMigrations(path);
    const broken = {
      '9999_broken': {
        up: () => Promise.reject(new Error('broken migration')),
      },
    };
    await expect(checkMigrations(path, broken)).rejects.toThrow('broken migration');

    expect(await applied()).toBe(before);
    expect(readdirSync(dir).filter((name) => name.includes('migration-check'))).toEqual([]);
  });

  it('rebuild projects for per-machine paths and keep what points at them', async () => {
    const database = open(join(dir, 'board.db'));
    await runMigrations(database, '0023_machine_replicas');
    await seed(database);
    await sql`update projects set key = 'AL', next_task_number = 7`.execute(database.db);
    await runMigrations(database);

    const count = async (table: string): Promise<number> =>
      (await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(database.db))
        .rows[0]?.n ?? -1;
    expect(await count('projects')).toBe(1);
    expect(await count('boards')).toBe(1);
    expect(await count('agents')).toBe(1);
    expect(await count('workspaces')).toBe(1);
    const { rows } = await sql<{ foreign_keys: number }>`pragma foreign_keys`.execute(database.db);
    expect(rows[0]?.foreign_keys).toBe(1);
    expect((await sql`pragma foreign_key_check`.execute(database.db)).rows).toEqual([]);
    const { rows: kept } = await sql<{ next: number }>`
      select next_task_number as next from projects
    `.execute(database.db);
    expect(kept[0]?.next).toBe(7);

    const insert = (id: string, machine: string | null, key: string) =>
      sql`
        insert into projects (id, path, open, created_at, last_opened_at, key, machine_id)
        values (${id}, '/srv/al', 1, 'a', 'a', ${key}, ${machine})
      `.execute(database.db);
    await expect(insert('p2', null, 'B1')).rejects.toThrow();
    await insert('p2', 'mac', 'B1');
    await expect(insert('p3', 'mac', 'B2')).rejects.toThrow();
  });

  it('deletes sessions’ notes that are only the usage-limit error, and their search text', async () => {
    const database = open(join(dir, 'board.db'));
    await runMigrations(database, '0023_machine_replicas');
    await seed(database);
    await runMigrations(database, '0036_pickup_task_sessions');
    const db = database.db as never;
    const ids = await sql<{ board: string; project: string }>`
      select id as board, project_id as project from boards
    `.execute(db);
    const { board, project } = ids.rows[0] ?? { board: '', project: '' };
    const limit = "You've hit your weekly limit · resets Dec 18, 4pm (UTC)";
    const prose = `# Problem\n\nThe chat showed "${limit}" and stopped.`;
    const note = (id: string, text: string, session: string | null) =>
      sql`
        insert into board_items (id, board_id, kind, x, y, width, height, z, data, created_at,
          updated_at, task_id, source_session_id)
        values (${id}, ${board}, 'note', 0, 0, 1, 1, 0, ${JSON.stringify({ text })}, 'a', 'a',
          't1', ${session})
      `.execute(db);
    await note('junk', limit, 's1');
    await note('prose', prose, 's1');
    await note('owner', limit, null);
    await sql`
      insert into search_docs (kind, id, project_id, task_id, title, body)
      values ('task', 't1', ${project}, 't1', 'Fix', ${`${limit}\n${prose}\n${limit}\nAL-1 open`})
    `.execute(db);
    await runMigrations(database);

    const { rows } = await sql<{ id: string }>`
      select id from board_items where kind = 'note' order by id
    `.execute(db);
    expect(rows.map((r) => r.id)).toEqual(['owner', 'prose']);
    const { rows: docs } = await sql<{ body: string }>`
      select body from search_docs where id = 't1'
    `.execute(db);
    expect(docs[0]?.body).toBe(`${prose}\n${limit}\nAL-1 open`);
  });

  it('give open default-titled tasks their first chat’s title, and pass over chat-less ones', async () => {
    const database = open(join(dir, 'board.db'));
    await runMigrations(database, '0023_machine_replicas');
    await seed(database);
    await runMigrations(database, '0037_drop_limit_notes');
    const db = database.db as never;
    const { rows: projects } = await sql<{ id: string }>`select id from projects`.execute(db);
    const project = projects[0]?.id ?? '';
    const task = (id: string, number: number, title: string) =>
      sql`
        insert into tasks (id, project_id, number, parent_id, requester_id, rank, title, state,
          lifecycle, start_when_ready, owner_review, priority, starred, created_by, aliases,
          labels, plugin_data, close_evidence, created_at, updated_at)
        values (${id}, ${project}, ${number}, null, null, ${number}, ${title}, '', 'open', 0, 0,
          null, 0, 'owner', '[]', '[]', '{}', '[]', 'a', 'a')
      `.execute(db);
    await task('chatless', 1, 'New agent');
    await task('titled', 2, 'New task');
    await sql`update agents set task_id = 'titled'`.execute(db);
    await runMigrations(database);

    const { rows } = await sql<{ id: string; title: string }>`
      select id, title from tasks order by id
    `.execute(db);
    expect(rows).toEqual([
      { id: 'chatless', title: 'New agent' },
      { id: 'titled', title: 'Build parser' },
    ]);
  });

  it('maps MCP server scopes to JSON and moves their secrets to the global scope', async () => {
    const database = open(join(dir, 'board.db'));
    await runMigrations(database, '0030_project_deleted');
    const db = database.db as never;
    const insert = (id: string, name: string, project: string | null) =>
      sql`
        insert into mcp_servers (id, project_id, name, transport, url, args, env, headers, auth,
          enabled, created_at, updated_at)
        values (${id}, ${project}, ${name}, 'http', 'https://x.test/mcp', '[]', '{}', '{}', 'none',
          1, 'a', 'a')
      `.execute(db);
    await insert('s-global', 'notes', null);
    await insert('s-project', 'docs', 'p1');
    await sql`
      insert into secrets (id, project_id, name, kind, value, key_id, created_at, updated_at)
      values ('k1', 'p1', 'mcp.s-project', 'value', 'v1.k.n.c', 'k', 'a', 'a')
    `.execute(db);
    await runMigrations(database);

    const { rows } = await sql<{ id: string; scope: string }>`
      select id, scope from mcp_servers order by id
    `.execute(db);
    expect(rows.map((r) => [r.id, JSON.parse(r.scope) as unknown])).toEqual([
      ['s-global', { kind: 'all' }],
      ['s-project', { kind: 'projects', projectIds: ['p1'] }],
    ]);
    const { rows: secret } = await sql<{ project_id: string | null }>`
      select project_id from secrets where id = 'k1'
    `.execute(db);
    expect(secret[0]?.project_id).toBeNull();
    await expect(insert('s-dup', 'notes', null)).rejects.toThrow();
  });

  it('keeps MCP servers that already share a name and leaves the name index off', async () => {
    const database = open(join(dir, 'board.db'));
    await runMigrations(database, '0030_project_deleted');
    const db = database.db as never;
    for (const [id, project] of [
      ['s1', null],
      ['s2', 'p1'],
    ] as const) {
      await sql`
        insert into mcp_servers (id, project_id, name, transport, url, args, env, headers, auth,
          enabled, created_at, updated_at)
        values (${id}, ${project}, 'docs', 'http', 'https://x.test/mcp', '[]', '{}', '{}', 'none',
          1, 'a', 'a')
      `.execute(db);
    }
    await runMigrations(database);
    const { rows } = await sql<{ n: number }>`select count(*) as n from mcp_servers`.execute(db);
    expect(rows[0]?.n).toBe(2);
  });
});
