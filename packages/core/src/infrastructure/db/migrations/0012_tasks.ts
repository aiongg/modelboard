import type { Kysely, RawBuilder } from 'kysely';
import { sql } from 'kysely';

// Frozen copies of the key and colour rules as this migration shipped; shared's may change.

const PROJECT_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
] as const;

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U', 'Y']);

/** The folder name's words, upper case and letters only: `sushi-stt` → SUSHI, STT; `fooBar` → FOO, BAR. */
const nameWords = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toUpperCase());

/** Keys to try for a folder name, best first; may repeat. */
function* keyCandidates(name: string): Generator<string> {
  const words = nameWords(name);
  const letters = words.join('');
  if (words.length >= 2)
    yield words
      .slice(0, 4)
      .map((w) => w[0])
      .join('');
  if (letters.length >= 2) {
    const first = letters[0] ?? '';
    const rest = letters.slice(1);
    const consonants = rest.split('').filter((c) => !VOWELS.has(c));
    // First letter and the next consonant (`learn` → LR), then any later letter.
    for (const c of [...consonants, ...rest.split('')]) yield first + c;
    for (let i = 0; i < rest.length; i++) {
      for (let j = i + 1; j < rest.length; j++) yield first + (rest[i] ?? '') + (rest[j] ?? '');
    }
  }
  // Every 2–4 letter key in order, so a key is always found.
  const head = letters[0] ?? 'P';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of alphabet) yield head + a;
  for (const a of alphabet) for (const b of alphabet) yield head + a + b;
  for (const a of alphabet)
    for (const b of alphabet) for (const c of alphabet) yield head + a + b + c;
}

/**
 * A key for a project in folder `path` that none of `taken` has: the initials of a name of
 * several words (`sushi-stt` → SS), else its first letter and next consonant (`learn` → LR),
 * else the first free 2–4 letter key.
 */
const deriveProjectKey = (path: string, taken: Iterable<string>): string => {
  const used = new Set(taken);
  const name = path.replace(/\/+$/, '').split('/').pop() ?? '';
  for (const key of keyCandidates(name)) {
    if (key.length >= 2 && key.length <= 4 && !used.has(key)) return key;
  }
  throw new Error('No free project key');
};

/** The palette colour fewest of `used` have, earliest in the palette on a tie. */
const pickProjectColor = (used: Iterable<string>): string => {
  const counts = new Map<string, number>(PROJECT_COLORS.map((c) => [c, 0]));
  for (const color of used) counts.set(color, (counts.get(color) ?? 0) + 1);
  let best: string = PROJECT_COLORS[0];
  for (const color of PROJECT_COLORS) {
    if ((counts.get(color) ?? 0) < (counts.get(best) ?? 0)) best = color;
  }
  return best;
};

/**
 * Tasks, their dependencies, asks and journal, and the owner's board of slots; projects get a
 * key, a colour and a task counter; agents a task and role; board items the card columns.
 *
 * Workers on an earlier release keep reading these tables: every added column has a default
 * or allows null, so their inserts still work, and nothing they read is renamed or dropped.
 * Existing projects get keys and colours here, in creation order.
 */
export const addTasks = async (
  db: Kysely<unknown>,
  text: 'text' | RawBuilder<unknown>,
  real: 'real' | 'double precision',
): Promise<void> => {
  await db.schema.alterTable('projects').addColumn('key', text).execute();
  await db.schema.alterTable('projects').addColumn('color', text).execute();
  await db.schema
    .alterTable('projects')
    .addColumn('next_task_number', 'integer', (c) => c.notNull().defaultTo(1))
    .execute();

  const projects = await sql<{ id: string; path: string }>`
    select id, path from projects order by created_at, id
  `.execute(db);
  const keys: string[] = [];
  const colors: string[] = [];
  for (const { id, path } of projects.rows) {
    const key = deriveProjectKey(path, keys);
    const color = pickProjectColor(colors);
    keys.push(key);
    colors.push(color);
    await sql`update projects set key = ${key}, color = ${color} where id = ${id}`.execute(db);
  }
  await db.schema.createIndex('projects_key').unique().on('projects').column('key').execute();

  await db.schema
    .createTable('tasks')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('project_id', text, (c) => c.notNull().references('projects.id').onDelete('cascade'))
    .addColumn('number', 'integer', (c) => c.notNull())
    .addColumn('parent_id', text, (c) => c.references('tasks.id').onDelete('set null'))
    .addColumn('requester_id', text, (c) => c.references('tasks.id').onDelete('set null'))
    .addColumn('rank', real, (c) => c.notNull())
    .addColumn('title', text, (c) => c.notNull())
    .addColumn('state', text, (c) => c.notNull())
    .addColumn('lifecycle', text, (c) => c.notNull())
    .addColumn('start_when_ready', 'integer', (c) => c.notNull())
    .addColumn('owner_review', 'integer', (c) => c.notNull())
    .addColumn('priority', text)
    .addColumn('starred', 'integer', (c) => c.notNull())
    .addColumn('created_by', text, (c) => c.notNull())
    /** JSON arrays of strings. */
    .addColumn('aliases', text, (c) => c.notNull())
    .addColumn('labels', text, (c) => c.notNull())
    /** JSON object. */
    .addColumn('plugin_data', text, (c) => c.notNull())
    .addColumn('closed_by', text)
    .addColumn('closed_at', text)
    .addColumn('close_summary', text)
    /** JSON array of item ids. */
    .addColumn('close_evidence', text, (c) => c.notNull())
    /** JSON objects: `TaskReview`, `TaskTurn`, `TaskStall`. */
    .addColumn('review', text)
    .addColumn('last_turn', text)
    .addColumn('stall', text)
    .addColumn('seen_at', text)
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .addUniqueConstraint('tasks_project_id_number', ['project_id', 'number'])
    .execute();
  await db.schema.createIndex('tasks_parent_id').on('tasks').column('parent_id').execute();
  await db.schema.createIndex('tasks_requester_id').on('tasks').column('requester_id').execute();

  await db.schema
    .createTable('task_dependencies')
    .addColumn('task_id', text, (c) => c.notNull().references('tasks.id').onDelete('cascade'))
    .addColumn('depends_on_id', text, (c) => c.notNull().references('tasks.id').onDelete('cascade'))
    .addColumn('created_at', text, (c) => c.notNull())
    .addPrimaryKeyConstraint('task_dependencies_pk', ['task_id', 'depends_on_id'])
    .execute();
  await db.schema
    .createIndex('task_dependencies_depends_on_id')
    .on('task_dependencies')
    .column('depends_on_id')
    .execute();

  await db.schema
    .createTable('asks')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('task_id', text, (c) => c.notNull().references('tasks.id').onDelete('cascade'))
    .addColumn('session_id', text, (c) => c.references('agents.id').onDelete('set null'))
    .addColumn('kind', text, (c) => c.notNull())
    .addColumn('text', text, (c) => c.notNull())
    /** JSON array of `AskOption`. */
    .addColumn('options', text, (c) => c.notNull())
    .addColumn('default_option_id', text)
    .addColumn('blocking', 'integer', (c) => c.notNull())
    .addColumn('while_waiting', text)
    .addColumn('audience', text, (c) => c.notNull())
    /** JSON objects: `AskAnswer`, `AskEscalation`. */
    .addColumn('answer', text)
    .addColumn('answered_by', text)
    .addColumn('answered_at', text)
    .addColumn('escalation', text)
    .addColumn('created_at', text, (c) => c.notNull())
    .addColumn('updated_at', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('asks_task_id')
    .on('asks')
    .columns(['task_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('task_events')
    .addColumn('id', text, (c) => c.primaryKey())
    .addColumn('task_id', text, (c) => c.notNull().references('tasks.id').onDelete('cascade'))
    .addColumn('at', text, (c) => c.notNull())
    .addColumn('actor', text, (c) => c.notNull())
    .addColumn('type', text, (c) => c.notNull())
    /** JSON object. */
    .addColumn('payload', text, (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('task_events_task_id_at')
    .on('task_events')
    .columns(['task_id', 'at'])
    .execute();

  // One board per instance; an empty slot has no row.
  await db.schema
    .createTable('board_slots')
    .addColumn('slot_index', 'integer', (c) => c.primaryKey())
    .addColumn('kind', text, (c) => c.notNull())
    .addColumn('ref_id', text, (c) => c.notNull())
    .addColumn('machine_id', text)
    .execute();

  // Added columns carry no foreign keys: SQLite cannot drop a column that has one.
  await db.schema.alterTable('agents').addColumn('task_id', text).execute();
  await db.schema.alterTable('agents').addColumn('role', text).execute();
  await db.schema.createIndex('agents_task_id').on('agents').column('task_id').execute();

  await db.schema.alterTable('board_items').addColumn('task_id', text).execute();
  await db.schema
    .alterTable('board_items')
    .addColumn('pinned', 'integer', (c) => c.notNull().defaultTo(0))
    .execute();
  await db.schema.alterTable('board_items').addColumn('source_session_id', text).execute();
  await db.schema.alterTable('board_items').addColumn('supersedes_id', text).execute();
  await db.schema.createIndex('board_items_task_id').on('board_items').column('task_id').execute();
};

export const dropTasks = async (db: Kysely<unknown>): Promise<void> => {
  await db.schema.dropIndex('board_items_task_id').execute();
  for (const column of ['supersedes_id', 'source_session_id', 'pinned', 'task_id']) {
    await db.schema.alterTable('board_items').dropColumn(column).execute();
  }
  await db.schema.dropIndex('agents_task_id').execute();
  for (const column of ['role', 'task_id']) {
    await db.schema.alterTable('agents').dropColumn(column).execute();
  }
  for (const table of ['board_slots', 'task_events', 'asks', 'task_dependencies', 'tasks']) {
    await db.schema.dropTable(table).execute();
  }
  await db.schema.dropIndex('projects_key').execute();
  for (const column of ['next_task_number', 'color', 'key']) {
    await db.schema.alterTable('projects').dropColumn(column).execute();
  }
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await addTasks(db, 'text', 'real');
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await dropTasks(db);
}
