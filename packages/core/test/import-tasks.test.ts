import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { notesTaskId } from '../src/domain/notes-task.ts';
import {
  convertToTasks,
  IMPORTED_SLOTS,
} from '../src/infrastructure/db/migrations/0013_import_tasks.ts';
import type { DatabaseDialect } from '../src/index.ts';
import { migrateTestDatabase, openTestDatabase, testDialects } from './database.ts';
import type { TestDatabase } from './database.ts';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();

let database: TestDatabase;
const db = () => database.db as never;

/** A database as 0012 leaves it. */
const open = async (dialect: DatabaseDialect) => {
  database = await openTestDatabase(dialect, { migrate: false });
  await migrateTestDatabase(database, '0012_tasks');
};

afterEach(async () => {
  await database.close();
});

/** A project and its board, as 0012 leaves them. */
const project = async (key: string): Promise<{ id: string; board: string }> => {
  const id = randomUUID();
  const board = randomUUID();
  const at = ago(1000 * HOUR);
  await sql`
    insert into projects (id, path, open, tab_index, created_at, last_opened_at, key, color)
    values (${id}, ${`/srv/${key}`}, 1, null, ${at}, ${at}, ${key}, 'blue')
  `.execute(db());
  await sql`
    insert into boards (id, project_id, created_at, updated_at) values (${board}, ${id}, ${at}, ${at})
  `.execute(db());
  return { id, board };
};

interface AgentSpec {
  project: string;
  title: string;
  created: string;
  active?: string | null;
  parent?: string;
  /** The first message picks up from `parent`; else, with a parent, the parent opened it. */
  pickup?: boolean;
  pendingPickup?: boolean;
  messages?: number;
  turns?: number;
  outputTokens?: number;
  status?: string;
}

const agent = async (spec: AgentSpec): Promise<string> => {
  const id = randomUUID();
  const pending =
    spec.pendingPickup && spec.parent
      ? JSON.stringify({ agentId: spec.parent, itemId: null, title: 'x', context: 'y' })
      : null;
  await sql`
    insert into agents (id, project_id, title, model, effort, account, parent_agent_id,
      claude_session_id, status, last_activity_at, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, cost_usd, created_at, updated_at, pending_pickup)
    values (${id}, ${spec.project}, ${spec.title}, 'opus', 'high', null, ${spec.parent ?? null},
      null, ${spec.status ?? 'idle'}, ${spec.active ?? null}, 0, ${spec.outputTokens ?? 50_000},
      0, 0, 0, ${spec.created}, ${spec.created}, ${pending})
  `.execute(db());
  const messages = spec.messages ?? 3;
  for (let seq = 0; seq < messages; seq++) {
    const data =
      seq > 0 || !spec.parent
        ? { text: 'more', source: 'user' }
        : spec.pickup
          ? { text: '', source: 'user', pickup: { agentId: spec.parent, itemId: null } }
          : { text: 'Do the work', source: { agentId: spec.parent } };
    await mark(id, seq * 2, 'user_message', data);
  }
  for (let n = 0; n < (spec.turns ?? messages); n++) await mark(id, n * 2 + 1, 'turn_result', {});
  return id;
};

const mark = async (agentId: string, seq: number, kind: string, data: object) => {
  await sql`
    insert into agent_marks (id, agent_id, seq, kind, data, created_at)
    values (${randomUUID()}, ${agentId}, ${seq}, ${kind}, ${JSON.stringify(data)}, ${ago(0)})
  `.execute(db());
};

const item = async (
  board: string,
  kind: string,
  {
    data = {},
    agentId = null,
    x = 0,
    y = 0,
  }: { data?: object; agentId?: string | null; x?: number; y?: number } = {},
): Promise<string> => {
  const id = randomUUID();
  await sql`
    insert into board_items (id, board_id, kind, x, y, width, height, z, data, created_at,
      updated_at, agent_id)
    values (${id}, ${board}, ${kind}, ${x}, ${y}, 400, 300, 0, ${JSON.stringify(data)},
      ${ago(HOUR)}, ${ago(HOUR)}, ${agentId})
  `.execute(db());
  return id;
};

const window = (board: string, agentId: string, x: number, y: number) =>
  item(board, 'agent', { data: { agentId }, agentId, x, y });

const note = (board: string, source?: string) =>
  item(board, 'note', {
    data: { text: 'n', color: 'yellow', ...(source && { source: { agentId: source } }) },
  });

interface TaskRow {
  id: string;
  project_id: string;
  number: number;
  parent_id: string | null;
  requester_id: string | null;
  title: string;
  lifecycle: string;
  created_by: string;
  labels: string;
  closed_by: string | null;
  close_summary: string | null;
  last_turn: string | null;
}

const tasks = async () =>
  (await sql<TaskRow>`select * from tasks order by project_id, number`.execute(db())).rows;
const taskOf = async (agentId: string) =>
  (
    await sql<{ task_id: string | null }>`select task_id from agents where id = ${agentId}`.execute(
      db(),
    )
  ).rows[0]?.task_id ?? null;
const cardOf = async (itemId: string) =>
  (
    await sql<{ task_id: string | null; source_session_id: string | null }>`
      select task_id, source_session_id from board_items where id = ${itemId}
    `.execute(db())
  ).rows[0];
const slots = async () =>
  (
    await sql<{ ref_id: string }>`select ref_id from board_slots order by slot_index`.execute(db())
  ).rows.map((r) => r.ref_id);

describe.each(testDialects)('converting the board to tasks on %s', (dialect) => {
  beforeEach(() => open(dialect));

  it('makes tasks of chains, sub-tasks of opened agents, cards of items and fills the board', async () => {
    const p = await project('AL');
    const q = await project('BE');
    const at = (h: number) => ago(h * HOUR);
    const old = await agent({
      project: p.id,
      title: 'Old work',
      created: at(900),
      active: at(800),
    });
    const oldPickup = await agent({
      project: p.id,
      title: 'Old work (cont.)',
      created: at(850),
      active: at(820),
      parent: old,
      pickup: true,
    });
    const a1 = await agent({
      project: p.id,
      title: 'Build parser',
      created: at(72),
      active: at(48),
    });
    const a2 = await agent({
      project: p.id,
      title: 'Build parser (cont.)',
      created: at(47),
      active: at(24),
      parent: a1,
      pickup: true,
    });
    const branch = await agent({
      project: p.id,
      title: 'Parser benchmarks',
      created: at(30),
      active: at(2),
      parent: a1,
      pickup: true,
    });
    const opened = await agent({
      project: p.id,
      title: 'Lexer tests',
      created: at(20),
      active: at(1),
      parent: a2,
    });
    const elsewhere = await agent({
      project: q.id,
      title: 'Docs site',
      created: at(10),
      active: at(0.2),
      parent: opened,
    });
    const waiting = await agent({
      project: p.id,
      title: 'Lexer tests (cont.)',
      created: at(0.5),
      parent: opened,
      pendingPickup: true,
      messages: 0,
    });
    const empty = await agent({ project: p.id, title: 'New agent', created: at(5), messages: 0 });
    const quick = await agent({
      project: p.id,
      title: 'Quick question',
      created: at(5),
      active: at(5),
      messages: 1,
      outputTokens: 300,
    });
    const oneTurnWork = await agent({
      project: p.id,
      title: 'Fix the build',
      created: at(100),
      active: at(99),
      messages: 1,
    });

    await window(p.board, a2, 500, 0);
    await window(p.board, opened, 0, 0);
    await window(p.board, oneTurnWork, 100, 50);
    await window(p.board, branch, 0, 200);
    await window(p.board, old, 0, 400);
    await window(q.board, elsewhere, 0, 0);
    const parserNote = await note(p.board, a2);
    const oldNote = await note(p.board, oldPickup);
    const looseNote = await note(p.board);
    const github = await item(p.board, 'github', { data: { repo: 'o/r', items: [1] } });
    const crossNote = await note(q.board, opened);

    await convertToTasks(db(), NOW);

    const all = await tasks();
    const byTitle = new Map(all.map((t) => [t.title, t]));
    // Old chain: done; the newest title loses its pickup suffix.
    expect(byTitle.get('Old work')).toMatchObject({
      number: 1,
      lifecycle: 'done',
      closed_by: 'system',
      close_summary: 'Imported from the board',
      labels: '["imported"]',
    });
    const parser = byTitle.get('Build parser');
    const bench = byTitle.get('Parser benchmarks');
    const lexer = byTitle.get('Lexer tests');
    const docs = byTitle.get('Docs site');
    const fix = byTitle.get('Fix the build');
    expect(parser).toMatchObject({ lifecycle: 'open', parent_id: null, labels: '[]' });
    expect(JSON.parse(parser?.last_turn ?? 'null')).toEqual({
      kind: 'none',
      at: at(24),
      waitsOnChildren: false,
    });
    // A second pickup is a task of its own beside the first.
    expect(bench).toMatchObject({ parent_id: null, requester_id: null, created_by: 'owner' });
    // An opened agent is a sub-task; one in another project only names its requester.
    expect(lexer).toMatchObject({
      parent_id: parser?.id,
      requester_id: parser?.id,
      created_by: a2,
    });
    expect(docs).toMatchObject({
      project_id: q.id,
      parent_id: null,
      requester_id: lexer?.id,
      created_by: opened,
    });
    expect(fix).toBeDefined();

    expect(await taskOf(old)).toBe(byTitle.get('Old work')?.id);
    expect(await taskOf(oldPickup)).toBe(byTitle.get('Old work')?.id);
    expect(await taskOf(a1)).toBe(parser?.id);
    expect(await taskOf(a2)).toBe(parser?.id);
    expect(await taskOf(waiting)).toBe(lexer?.id);
    expect(await taskOf(empty)).toBeNull();
    expect(await taskOf(quick)).toBeNull();

    // Numbers per project in creation order; the notes to-do comes last.
    const pTasks = all.filter((t) => t.project_id === p.id);
    expect(pTasks.map((t) => t.title)).toEqual([
      'Old work',
      'Fix the build',
      'Build parser',
      'Parser benchmarks',
      'Lexer tests',
      'Notes',
    ]);
    expect(pTasks.map((t) => t.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(all.filter((t) => t.project_id === q.id).map((t) => t.title)).toEqual([
      'Docs site',
      'Notes',
    ]);
    const { rows: counters } = await sql<{ next_task_number: number }>`
      select next_task_number from projects order by key
    `.execute(db());
    expect(counters.map((r) => r.next_task_number)).toEqual([7, 3]);
    const { rows: events } = await sql<{ actor: string; type: string; payload: string }>`
      select actor, type, payload from task_events
    `.execute(db());
    expect(events).toHaveLength(all.length);
    expect(new Set(events.map((e) => `${e.actor} ${e.type} ${e.payload}`))).toEqual(
      new Set(['system created {"imported":true}']),
    );

    expect(await cardOf(parserNote)).toEqual({ task_id: parser?.id, source_session_id: a2 });
    expect(await cardOf(oldNote)).toMatchObject({ task_id: byTitle.get('Old work')?.id });
    expect(await cardOf(looseNote)).toEqual({
      task_id: notesTaskId(p.id),
      source_session_id: null,
    });
    expect(await cardOf(github)).toMatchObject({ task_id: notesTaskId(p.id) });
    expect(await cardOf(crossNote)).toMatchObject({ task_id: notesTaskId(q.id) });

    // Most recent project first, then reading order of the windows; done tasks stay off.
    expect(await slots()).toEqual([docs?.id, lexer?.id, parser?.id, fix?.id, bench?.id]);
  });

  it('changes nothing on a second run and adds only what is new', async () => {
    const p = await project('AL');
    const a1 = await agent({
      project: p.id,
      title: 'Build parser',
      created: ago(3 * HOUR),
      active: ago(HOUR),
    });
    await window(p.board, a1, 0, 0);
    await note(p.board);
    await convertToTasks(db(), NOW);
    const first = { tasks: await tasks(), slots: await slots() };

    await convertToTasks(db(), NOW);
    expect(await tasks()).toEqual(first.tasks);
    expect(await slots()).toEqual(first.slots);

    const later = await agent({
      project: p.id,
      title: 'Build parser (cont.)',
      created: ago(0.5 * HOUR),
      parent: a1,
      pickup: true,
    });
    const laterNote = await note(p.board);
    await sql`delete from board_slots`.execute(db());
    await convertToTasks(db(), NOW);
    expect(await tasks()).toEqual(first.tasks);
    expect(await taskOf(later)).toBe(await taskOf(a1));
    expect(await cardOf(laterNote)).toMatchObject({ task_id: notesTaskId(p.id) });
    // The board is the owner's once set: a run that makes no task leaves it alone.
    expect(await slots()).toEqual([]);
  });

  it(`fills at most ${String(IMPORTED_SLOTS)} slots, newest first`, async () => {
    const p = await project('AL');
    const ids: string[] = [];
    for (let i = 0; i < IMPORTED_SLOTS + 2; i++) {
      const id = await agent({
        project: p.id,
        title: `Task ${String(i)}`,
        created: ago(100 * HOUR),
        active: ago((20 - i) * HOUR),
      });
      await window(p.board, id, i * 10, 0);
      ids.push(id);
    }
    await convertToTasks(db(), NOW);
    const expected = await Promise.all(ids.slice(2).map(taskOf));
    expect(await slots()).toEqual(expected);
  });

  it('runs as a migration and is undone by its down', async () => {
    const p = await project('AL');
    // `up` converts as of the real time.
    const recent = new Date(Date.now() - HOUR).toISOString();
    const a1 = await agent({
      project: p.id,
      title: 'Build parser',
      created: recent,
      active: recent,
    });
    await window(p.board, a1, 0, 0);
    await migrateTestDatabase(database);
    expect(await taskOf(a1)).not.toBeNull();
    expect(await slots()).toHaveLength(1);
    await migrateTestDatabase(database, '0012_tasks');
    expect(await tasks()).toEqual([]);
    expect(await taskOf(a1)).toBeNull();
    expect(await slots()).toEqual([]);
  });
});
