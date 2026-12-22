import { deriveProjectKey } from '@modelboard/shared';
import type { Project } from '@modelboard/shared';

/**
 * What a machine in instance mode holds that the hub takes over when the machine moves to runner
 * mode, in insert order (a row's references come first). `columns` are the stored columns of this
 * release without generated ones; `key` identifies a row.
 */
export const SNAPSHOT_TABLES = [
  {
    name: 'projects',
    key: ['id'],
    columns: [
      'id',
      'path',
      'open',
      'tab_index',
      'created_at',
      'last_opened_at',
      'key',
      'color',
      'palette_color',
      'next_task_number',
      'next_subtask_number',
      'machine_id',
      'numbering_project_id',
      'remotes',
      'deleted_at',
    ],
  },
  { name: 'boards', key: ['id'], columns: ['id', 'project_id', 'created_at', 'updated_at'] },
  {
    name: 'agents',
    key: ['id'],
    columns: [
      'id',
      'project_id',
      'title',
      'model',
      'effort',
      'account',
      'parent_agent_id',
      'claude_session_id',
      'status',
      'last_activity_at',
      'turn_started_at',
      'background_jobs',
      'background_tasks',
      'waiting_prompts',
      'input_tokens',
      'output_tokens',
      'cache_read_tokens',
      'cache_write_tokens',
      'cost_usd',
      'context_used_tokens',
      'context_max_tokens',
      'handoff_turn_started_at',
      'handoff_after_activity_at',
      'handoff_manual_turn_started_at',
      'pending_pickup',
      'task_id',
      'role',
      'closed_at',
      'forked_from',
      'rewinds',
      'handoff_to',
      'fresh_start',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'board_items',
    key: ['id'],
    columns: [
      'id',
      'board_id',
      'kind',
      'x',
      'y',
      'width',
      'height',
      'z',
      'data',
      'agent_id',
      'task_id',
      'pinned',
      'source_session_id',
      'supersedes_id',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'agent_sessions',
    key: ['agent_id', 'ordinal'],
    columns: ['agent_id', 'ordinal', 'claude_session_id', 'config_dir', 'created_at'],
  },
  {
    name: 'agent_marks',
    key: ['id'],
    columns: [
      'id',
      'agent_id',
      'seq',
      'kind',
      'session_ordinal',
      'after_entry_id',
      'claude_uuid',
      'block_index',
      'data',
      'created_at',
    ],
  },
  {
    name: 'tasks',
    key: ['id'],
    columns: [
      'id',
      'project_id',
      'number',
      'path',
      'next_child_number',
      'parent_id',
      'requester_id',
      'rank',
      'title',
      'state',
      'lifecycle',
      'start_when_ready',
      'session_model',
      'session_effort',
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
      'merged_into',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'task_dependencies',
    key: ['task_id', 'depends_on_id'],
    columns: ['task_id', 'depends_on_id', 'created_at'],
  },
  {
    name: 'asks',
    key: ['id'],
    columns: [
      'id',
      'task_id',
      'session_id',
      'kind',
      'text',
      'options',
      'default_option_id',
      'blocking',
      'while_waiting',
      'audience',
      'answer',
      'answered_by',
      'answered_at',
      'escalation',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'task_events',
    key: ['id'],
    columns: ['id', 'task_id', 'at', 'actor', 'type', 'payload'],
  },
  {
    name: 'task_catchups',
    key: ['task_id'],
    columns: [
      'task_id',
      'text',
      'updated_at',
      'updated_by',
      'covers',
      'refresh_started_at',
      'refresh_error',
    ],
  },
] as const;

export type SnapshotTableName = (typeof SNAPSHOT_TABLES)[number]['name'];
export type SnapshotRow = Record<string, unknown>;

export interface SnapshotTableSpec {
  readonly name: SnapshotTableName;
  readonly key: readonly string[];
  readonly columns: readonly string[];
}

export const snapshotTable = (name: SnapshotTableName): SnapshotTableSpec => {
  const spec = SNAPSHOT_TABLES.find((t) => t.name === name);
  if (!spec) throw new Error(`Unknown snapshot table ${name}`);
  return spec;
};

/** The first line of an export: where the outbox stood when the rows were read. */
export interface SnapshotHeader {
  type: 'header';
  version: 1;
  /** The count of migrations the machine had run. */
  schema: number;
  /** The last outbox seq at the moment of the read; ops up to it are in the rows. */
  outboxSeq: number;
  counts: Record<string, number>;
}

export interface MachineSnapshot {
  header: SnapshotHeader;
  rows: Record<SnapshotTableName, SnapshotRow[]>;
}

/** One line of ndjson per row, after the header. */
export const snapshotLines = (snapshot: MachineSnapshot): string[] => [
  JSON.stringify(snapshot.header),
  ...SNAPSHOT_TABLES.flatMap(({ name }) =>
    snapshot.rows[name].map((row) => JSON.stringify({ t: name, row })),
  ),
];

/** Reads what `snapshotLines` wrote; throws on a file that is not an export. */
export const parseSnapshot = (lines: Iterable<string>): MachineSnapshot => {
  let header: SnapshotHeader | undefined;
  const rows = Object.fromEntries(SNAPSHOT_TABLES.map((t) => [t.name, []])) as unknown as Record<
    SnapshotTableName,
    SnapshotRow[]
  >;
  for (const line of lines) {
    if (line.trim() === '') continue;
    const value = JSON.parse(line) as Record<string, unknown>;
    if (header === undefined) {
      if (value['type'] !== 'header' || value['version'] !== 1) {
        throw new Error('The export does not start with a header');
      }
      header = value as unknown as SnapshotHeader;
      continue;
    }
    const table = SNAPSHOT_TABLES.find((t) => t.name === value['t']);
    const row = value['row'];
    // A table a later release exports is not ours to import.
    if (!table) continue;
    if (typeof row !== 'object' || row === null) throw new Error('A row of the export is empty');
    rows[table.name].push(row as SnapshotRow);
  }
  if (header === undefined) throw new Error('The export is empty');
  for (const [name, count] of Object.entries(header.counts)) {
    const table = SNAPSHOT_TABLES.find((t) => t.name === name);
    if (table && rows[table.name].length !== count) {
      throw new Error(
        `The export is cut short: ${name} has ${String(rows[table.name].length)} of ${String(count)} rows`,
      );
    }
  }
  return { header, rows };
};

/** What the hub learns of a machine's project before it takes it over. */
export interface IncomingProject {
  id: string;
  path: string;
  key: string | null;
  remotes: readonly string[];
}

export interface ProjectImportPlan {
  id: string;
  path: string;
  /** The key the machine used. */
  oldKey: string | null;
  /** The key the project has on the hub, unique among projects. */
  key: string;
  /** The hub project whose key and counters its tasks take; null for its own. */
  numberingProjectId: string | null;
  /** The hub has a project of this machine and path with another id. */
  pathTaken: boolean;
}

/**
 * The project whose numbering a folder with `remotes` joins: of `projects` that number their own
 * tasks, one that shares a remote with it, the hub's before machines', then the oldest.
 */
export const numberingFor = (
  remotes: readonly string[],
  projects: readonly Project[],
): Project | undefined => {
  const own = new Set(remotes);
  return projects
    .filter((p) => p.numberingProjectId === null && p.remotes.some((r) => own.has(r)))
    .toSorted(
      (a, b) =>
        Number(a.machineId !== null) - Number(b.machineId !== null) ||
        a.createdAt.localeCompare(b.createdAt),
    )[0];
};

/**
 * How the machine's projects land on the hub. A project whose git remote matches a project of
 * the hub that has its own numbering joins that numbering; the others keep their own, with the
 * machine's key when it is free and a derived one when not.
 *
 * `existing` are the hub's projects with their remotes (those of this machine's earlier import
 * included). Projects of the same machine already on the hub, with the same id, are not clashes.
 */
export const planProjectImport = (
  machineId: string,
  incoming: readonly IncomingProject[],
  existing: readonly Project[],
): ProjectImportPlan[] => {
  const ids = new Set(incoming.map((p) => p.id));
  const others = existing.filter((p) => !ids.has(p.id));
  const taken = new Set(existing.map((p) => p.key));
  const plan: ProjectImportPlan[] = [];
  for (const project of incoming) {
    // The machine sends them normalized, as the hub's are.
    const numbering = numberingFor(project.remotes, others);
    const kept = existing.find((p) => p.id === project.id);
    let key = kept?.key ?? project.key;
    if (key === null || (kept === undefined && taken.has(key))) {
      key = deriveProjectKey(project.path, taken);
    }
    taken.add(key);
    plan.push({
      id: project.id,
      path: project.path,
      oldKey: project.key,
      key,
      numberingProjectId: numbering?.id ?? null,
      pathTaken: others.some((p) => p.machineId === machineId && p.path === project.path),
    });
  }
  return plan;
};
