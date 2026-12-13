import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_AGENT_TITLE, PICKUP_SUFFIX } from '@modelboard/shared';
import type { Kysely, RawBuilder } from 'kysely';
import { sql } from 'kysely';

/**
 * Turns the board's agents and items into tasks and cards. Portable SQL: PostgreSQL runs it too.
 *
 * - Agents linked by pickups form a chain, which becomes one task with those agents as its
 *   sessions. A chat picked up more than once continues in its first pickup; each later pickup
 *   starts a task of its own beside it (same parent).
 * - An agent opened by another agent (`open_agents`) starts a sub-task of that agent's task.
 * - A chain active in the last week stays open; older ones are closed as done by the system,
 *   labelled `imported`.
 * - A lone agent that did next to nothing (no message, or one short exchange) stays a chat.
 * - Notes an agent wrote, and items whose session is recorded, become cards on that agent's task;
 *   other notes, GitHub, file and diff items become cards on a "Notes" to-do of their project.
 *   Agent windows stay as they are.
 * - The board gets the most recently active open tasks that have an agent window, in reading
 *   order, when it has no slots yet.
 *
 * Runs again safely: agents and items that already have a task keep it, an agent joins the task
 * of its chain, and only what has none gets one. Transcripts are only read. Workers on earlier
 * releases read agents and board items; only columns they don't know are written.
 */

/** A chain last active (or with a session made) within this long stays open. */
const OPEN_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;
/** Slots the board gets. */
export const IMPORTED_SLOTS = 12;
/** A lone agent stays a chat when its one exchange wrote less than this. */
const SHORT_CHAT_OUTPUT_TOKENS = 4_000;
const BUSY_STATUSES: ReadonlySet<string> = new Set(['running', 'queued', 'awaiting_permission']);
const CARD_KINDS = ['note', 'github', 'file', 'diff'] as const;
export const NOTES_TASK_TITLE = 'Notes';
export const IMPORTED_LABEL = 'imported';
export const IMPORTED_SUMMARY = 'Imported from the board';
/** Rows per statement, well under either engine's parameter limit. */
const CHUNK = 200;

interface AgentRow {
  id: string;
  project_id: string;
  title: string;
  parent_agent_id: string | null;
  pending_pickup: string | null;
  status: string;
  last_activity_at: string | null;
  output_tokens: number;
  task_id: string | null;
  created_at: string;
}

interface ItemRow {
  id: string;
  kind: string;
  project_id: string;
  source_session_id: string | null;
  /** Notes only. */
  data: string | null;
}

interface NewTask {
  id: string;
  projectId: string;
  parentId: string | null;
  requesterId: string | null;
  title: string;
  open: boolean;
  createdBy: string;
  /** When the chain last did something; null when it never ran. */
  lastActivity: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Chain {
  root: AgentRow;
  /** In creation order. */
  members: AgentRow[];
  /** The chain whose task asked for this one: the opener's, or for a later pickup its origin's. */
  requester: Chain | null;
  taskId: string | null;
}

const parseObject = (text: string | null): Record<string, unknown> | null => {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const agentIdIn = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null) return null;
  const id = (value as Record<string, unknown>)['agentId'];
  return typeof id === 'string' ? id : null;
};

/** A UUID derived from `name`, so a rerun finds what an earlier run made. */
const stableUuid = (name: string): string => {
  const hash = createHash('sha1').update(`modelboard:${name}`).digest();
  hash.writeUInt8((hash.readUInt8(6) & 0x0f) | 0x50, 6);
  hash.writeUInt8((hash.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const notesTaskId = (projectId: string): string => stableUuid(`notes-task:${projectId}`);

const chunks = <T>(rows: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
  return out;
};

/** Sets `column` per id, a chunk of rows per statement. */
const updateColumn = async (
  db: Kysely<unknown>,
  table: 'agents' | 'board_items',
  column: 'task_id' | 'source_session_id',
  values: ReadonlyMap<string, string>,
): Promise<void> => {
  for (const part of chunks([...values])) {
    const cases = sql.join(
      part.map(([id, value]) => sql`when ${id} then ${value}`),
      sql` `,
    );
    const ids = sql.join(part.map(([id]) => sql`${id}`));
    await sql`
      update ${sql.table(table)} set ${sql.ref(column)} = case id ${cases} end
      where id in (${ids})
    `.execute(db);
  }
};

const insertRows = async (
  db: Kysely<unknown>,
  table: string,
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
): Promise<void> => {
  const names = sql.join(columns.map((c) => sql.ref(c)));
  for (const part of chunks(rows)) {
    const values = sql.join(
      part.map((row): RawBuilder<unknown> => sql`(${sql.join(row.map((v) => sql`${v}`))})`),
    );
    await sql`insert into ${sql.table(table)} (${names}) values ${values}`.execute(db);
  }
};

/** The newest member's title without the pickup suffix; untitled members are skipped. */
const chainTitle = (members: readonly AgentRow[]): string => {
  const titled = members.filter((a) => a.title.trim() !== DEFAULT_AGENT_TITLE);
  const title = (titled.at(-1)?.title ?? DEFAULT_AGENT_TITLE).trim();
  const bare = title.endsWith(PICKUP_SUFFIX) ? title.slice(0, -PICKUP_SUFFIX.length).trim() : title;
  return bare === '' ? title : bare;
};

const latest = (times: readonly (string | null)[]): string | null =>
  times.reduce<string | null>(
    (max, t) => (t !== null && (max === null || t > max) ? t : max),
    null,
  );

export const convertToTasks = async (db: Kysely<unknown>, now: Date): Promise<void> => {
  const nowIso = now.toISOString();
  const openSince = new Date(now.getTime() - OPEN_WITHIN_MS).toISOString();

  const [agentRows, firstMessages, activity, itemRows, windows, existingSlots] = await Promise.all([
    sql<AgentRow>`
      select id, project_id, title, parent_agent_id, pending_pickup, status, last_activity_at,
        output_tokens, task_id, created_at
      from agents order by created_at, id
    `.execute(db),
    // The first message of a chat that picked up carries the pickup; one opened by an agent
    // carries the opener's prompt. Older transcripts keep messages in agent_entries.
    sql<{ agent_id: string; data: string }>`
      select m.agent_id, m.data from agent_marks m join agents a on a.id = m.agent_id
      where a.parent_agent_id is not null and m.kind = 'user_message' and m.seq = (
        select min(f.seq) from agent_marks f where f.agent_id = m.agent_id and f.kind = 'user_message'
      )
      union all
      select e.agent_id, e.data from agent_entries e join agents a on a.id = e.agent_id
      where a.parent_agent_id is not null and e.kind = 'user_message' and e.seq = (
        select min(f.seq) from agent_entries f where f.agent_id = e.agent_id and f.kind = 'user_message'
      )
    `.execute(db),
    sql<{ agent_id: string; messages: number | string; turns: number | string }>`
      select agent_id,
        sum(case when kind = 'user_message' then 1 else 0 end) as messages,
        sum(case when kind = 'turn_result' then 1 else 0 end) as turns
      from (
        select agent_id, kind from agent_marks where kind in ('user_message', 'turn_result')
        union all
        select agent_id, kind from agent_entries where kind in ('user_message', 'turn_result')
      ) t
      group by agent_id
    `.execute(db),
    sql<ItemRow>`
      select i.id, i.kind, b.project_id, i.source_session_id,
        case when i.kind = 'note' then i.data end as data
      from board_items i join boards b on b.id = i.board_id
      where i.task_id is null and i.kind in (${sql.join(CARD_KINDS.map((k) => sql`${k}`))})
      order by i.created_at, i.id
    `.execute(db),
    sql<{ agent_id: string; x: number; y: number }>`
      select agent_id, x, y from board_items where kind = 'agent' and agent_id is not null
    `.execute(db),
    sql<{ n: number | string }>`select count(*) as n from board_slots`.execute(db),
  ]);

  const agents = agentRows.rows;
  const byId = new Map(agents.map((a) => [a.id, a]));

  // Which agent each child picked up from, as its first message or pending pickup says.
  const pickupSources = new Map<string, Set<string>>();
  const notePickup = (agentId: string, from: string | null) => {
    if (from === null) return;
    const set = pickupSources.get(agentId) ?? new Set<string>();
    set.add(from);
    pickupSources.set(agentId, set);
  };
  for (const { agent_id, data } of firstMessages.rows) {
    notePickup(agent_id, agentIdIn(parseObject(data)?.['pickup']));
  }
  for (const a of agents) notePickup(a.id, agentIdIn(parseObject(a.pending_pickup)));
  const pickedUp = (a: AgentRow): boolean =>
    a.parent_agent_id !== null &&
    byId.has(a.parent_agent_id) &&
    (pickupSources.get(a.id)?.has(a.parent_agent_id) ?? false);

  // A chat continues in its first pickup; later pickups and opened agents start chains.
  const continues = new Map<string, string>();
  const next = new Map<string, string>();
  const branches = new Map<string, string>();
  const children = new Set<string>();
  for (const a of agents) {
    if (a.parent_agent_id === null || !byId.has(a.parent_agent_id)) continue;
    children.add(a.parent_agent_id);
    if (!pickedUp(a)) continue;
    if (next.has(a.parent_agent_id)) {
      branches.set(a.id, a.parent_agent_id);
    } else {
      continues.set(a.id, a.parent_agent_id);
      next.set(a.parent_agent_id, a.id);
    }
  }
  const chains: Chain[] = [];
  const chainByAgent = new Map<string, Chain>();
  for (const a of agents) {
    if (continues.has(a.id)) continue;
    const members: AgentRow[] = [];
    for (let m: AgentRow | undefined = a; m; m = byId.get(next.get(m.id) ?? '')) members.push(m);
    const chain: Chain = {
      root: a,
      members,
      requester: null,
      taskId: members.find((m) => m.task_id !== null)?.task_id ?? null,
    };
    chains.push(chain);
    for (const m of members) chainByAgent.set(m.id, chain);
  }
  const chainOf = (agentId: string): Chain | undefined => chainByAgent.get(agentId);
  // Agents are in creation order, so an opener's or origin's chain is linked before its own.
  for (const chain of chains) {
    const { root } = chain;
    const origin = branches.get(root.id);
    if (origin !== undefined) {
      chain.requester = chainOf(origin)?.requester ?? null;
    } else if (root.parent_agent_id !== null && byId.has(root.parent_agent_id)) {
      chain.requester = chainOf(root.parent_agent_id) ?? null;
    }
  }

  // Items and the agents they name.
  const items = itemRows.rows.map((row) => {
    const noted = row.kind === 'note' ? agentIdIn(parseObject(row.data)?.['source']) : null;
    const source = [noted, row.source_session_id].find((id) => id !== null && byId.has(id)) ?? null;
    return { ...row, source };
  });
  const sourced = new Set(items.flatMap((i) => (i.source === null ? [] : [i.source])));

  const counts = new Map(
    activity.rows.map((r) => [
      r.agent_id,
      { messages: Number(r.messages), turns: Number(r.turns) },
    ]),
  );
  const staysChat = (chain: Chain): boolean => {
    const { root, members } = chain;
    if (members.length > 1 || chain.requester !== null || branches.has(root.id)) return false;
    if (children.has(root.id) || sourced.has(root.id)) return false;
    const { messages, turns } = counts.get(root.id) ?? { messages: 0, turns: 0 };
    return (
      messages === 0 ||
      (messages === 1 && turns <= 1 && root.output_tokens < SHORT_CHAT_OUTPUT_TOKENS)
    );
  };

  // Tasks for chains that have none, parents before children.
  const created: NewTask[] = [];
  const projectOfTask = new Map<string, string>();
  const existingTaskIds = [...new Set(chains.flatMap((c) => c.taskId ?? []))];
  for (const part of chunks(existingTaskIds)) {
    const { rows } = await sql<{ id: string; project_id: string }>`
      select id, project_id from tasks where id in (${sql.join(part.map((id) => sql`${id}`))})
    `.execute(db);
    for (const row of rows) projectOfTask.set(row.id, row.project_id);
  }
  for (const chain of chains) {
    if (chain.taskId !== null || staysChat(chain)) continue;
    const { root, members } = chain;
    const requesterId = chain.requester?.taskId ?? null;
    const lastActivity = latest(members.map((m) => m.last_activity_at));
    const task: NewTask = {
      id: randomUUID(),
      projectId: root.project_id,
      // A task's parent is in its project; an opener elsewhere stays its requester only.
      parentId:
        requesterId !== null && projectOfTask.get(requesterId) === root.project_id
          ? requesterId
          : null,
      requesterId,
      title: chainTitle(members),
      open:
        members.some((m) => BUSY_STATUSES.has(m.status)) ||
        (latest(members.map((m) => m.last_activity_at ?? m.created_at)) ?? '') >= openSince,
      createdBy:
        root.parent_agent_id !== null && !branches.has(root.id) ? root.parent_agent_id : 'owner',
      lastActivity,
      createdAt: root.created_at,
      updatedAt: latest([lastActivity, root.created_at]) ?? root.created_at,
    };
    chain.taskId = task.id;
    projectOfTask.set(task.id, task.projectId);
    created.push(task);
  }

  // Agents join their chain's task.
  const agentTasks = new Map<string, string>();
  for (const chain of chains) {
    if (chain.taskId === null) continue;
    for (const m of chain.members) if (m.task_id === null) agentTasks.set(m.id, chain.taskId);
  }

  // Items: on their agent's task when it is in the item's project, else on the project's notes.
  const itemTasks = new Map<string, string>();
  const itemSources = new Map<string, string>();
  const notesProjects = new Set<string>();
  for (const item of items) {
    const taskId = item.source === null ? null : (chainOf(item.source)?.taskId ?? null);
    if (item.source !== null && item.source_session_id === null) {
      itemSources.set(item.id, item.source);
    }
    if (taskId !== null && projectOfTask.get(taskId) === item.project_id) {
      itemTasks.set(item.id, taskId);
    } else {
      itemTasks.set(item.id, notesTaskId(item.project_id));
      notesProjects.add(item.project_id);
    }
  }
  const notesIds = [...notesProjects].map(notesTaskId);
  const existingNotes = new Set<string>();
  for (const part of chunks(notesIds)) {
    const { rows } = await sql<{ id: string }>`
      select id from tasks where id in (${sql.join(part.map((id) => sql`${id}`))})
    `.execute(db);
    for (const row of rows) existingNotes.add(row.id);
  }
  const notesTasks: NewTask[] = [...notesProjects]
    .filter((projectId) => !existingNotes.has(notesTaskId(projectId)))
    .map((projectId) => ({
      id: notesTaskId(projectId),
      projectId,
      parentId: null,
      requesterId: null,
      title: NOTES_TASK_TITLE,
      open: true,
      createdBy: 'system',
      lastActivity: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

  // Numbers per project in creation order, from each project's counter.
  const newTasks = [...created, ...notesTasks];
  const projectIds = [...new Set(newTasks.map((t) => t.projectId))];
  const counters = new Map<string, number>();
  for (const part of chunks(projectIds)) {
    const { rows } = await sql<{ id: string; next_task_number: number | string }>`
      select id, next_task_number from projects
      where id in (${sql.join(part.map((id) => sql`${id}`))})
    `.execute(db);
    for (const row of rows) counters.set(row.id, Number(row.next_task_number));
  }
  const numbers = new Map<string, number>();
  const ordered = [...newTasks].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  for (const task of ordered) {
    const number = counters.get(task.projectId) ?? 1;
    counters.set(task.projectId, number + 1);
    numbers.set(task.id, number);
  }

  // Parents before children: a chain's requester was created earlier.
  const byCreation = [...created].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  await insertRows(
    db,
    'tasks',
    [
      'id',
      'project_id',
      'number',
      'parent_id',
      'requester_id',
      'rank',
      'title',
      'state',
      'lifecycle',
      'start_when_ready',
      'owner_review',
      'priority',
      'starred',
      'created_by',
      'aliases',
      'labels',
      'plugin_data',
      'closed_by',
      'closed_at',
      'close_summary',
      'close_evidence',
      'review',
      'last_turn',
      'stall',
      'seen_at',
      'created_at',
      'updated_at',
    ],
    [...byCreation, ...notesTasks].map((t) => {
      const number = numbers.get(t.id) ?? 0;
      const turn =
        t.lastActivity === null
          ? null
          : JSON.stringify({ kind: 'none', at: t.lastActivity, waitsOnChildren: false });
      return [
        t.id,
        t.projectId,
        number,
        t.parentId,
        t.requesterId,
        number,
        t.title,
        '',
        t.open ? 'open' : 'done',
        0,
        0,
        null,
        0,
        t.createdBy,
        '[]',
        t.open ? '[]' : JSON.stringify([IMPORTED_LABEL]),
        '{}',
        t.open ? null : 'system',
        t.open ? null : t.updatedAt,
        t.open ? null : IMPORTED_SUMMARY,
        // Seen as of its last turn: the owner followed these chats on the board.
        '[]',
        null,
        turn,
        null,
        t.lastActivity,
        t.createdAt,
        t.updatedAt,
      ];
    }),
  );
  await insertRows(
    db,
    'task_events',
    ['id', 'task_id', 'at', 'actor', 'type', 'payload'],
    newTasks.map((t) => [
      randomUUID(),
      t.id,
      t.createdAt,
      'system',
      'created',
      '{"imported":true}',
    ]),
  );
  for (const projectId of projectIds) {
    await sql`
      update projects set next_task_number = ${counters.get(projectId) ?? 1} where id = ${projectId}
    `.execute(db);
  }
  await updateColumn(db, 'agents', 'task_id', agentTasks);
  await updateColumn(db, 'board_items', 'task_id', itemTasks);
  await updateColumn(db, 'board_items', 'source_session_id', itemSources);

  // The board is the owner's once it has slots, and a run that adds no task leaves it alone.
  if (created.length === 0 || Number(existingSlots.rows[0]?.n ?? 0) > 0) return;
  // The board: the newest open tasks with a window, by project (most recent first), each
  // project's in reading order of the window of its most recently active session.
  const windowOf = new Map(windows.rows.map((w) => [w.agent_id, w]));
  const membersOf = new Map(chains.map((c) => [c.taskId, c.members]));
  const tiles = created.flatMap((task) => {
    if (!task.open) return [];
    const members = membersOf.get(task.id) ?? [];
    const shown = members
      .filter((m) => windowOf.has(m.id))
      .sort((a, b) => (a.last_activity_at ?? '').localeCompare(b.last_activity_at ?? ''))
      .at(-1);
    const window = shown && windowOf.get(shown.id);
    return window ? [{ task, window, at: task.lastActivity ?? task.createdAt }] : [];
  });
  const picked = tiles.sort((a, b) => b.at.localeCompare(a.at)).slice(0, IMPORTED_SLOTS);
  const projectRecency = new Map<string, string>();
  for (const tile of picked) {
    if (!projectRecency.has(tile.task.projectId)) projectRecency.set(tile.task.projectId, tile.at);
  }
  picked.sort(
    (a, b) =>
      (projectRecency.get(b.task.projectId) ?? '').localeCompare(
        projectRecency.get(a.task.projectId) ?? '',
      ) ||
      a.window.y - b.window.y ||
      a.window.x - b.window.x,
  );
  await insertRows(
    db,
    'board_slots',
    ['slot_index', 'kind', 'ref_id', 'machine_id'],
    picked.map((tile, index) => [index, 'task', tile.task.id, null]),
  );
};

export async function up(db: Kysely<unknown>): Promise<void> {
  await convertToTasks(db, new Date());
}

/** Unlinks and deletes the tasks the conversion made: those whose journal says imported. */
export async function down(db: Kysely<unknown>): Promise<void> {
  const imported = sql`
    select task_id from task_events
    where type = 'created' and actor = 'system' and payload = '{"imported":true}'
  `;
  await sql`delete from board_slots where kind = 'task' and ref_id in (${imported})`.execute(db);
  await sql`update agents set task_id = null where task_id in (${imported})`.execute(db);
  await sql`
    update board_items set task_id = null, source_session_id = null where task_id in (${imported})
  `.execute(db);
  await sql`delete from tasks where id in (${imported})`.execute(db);
}
