import { childPath, TASK_LABELS_MAX, taskKey } from '@modelboard/shared';
import type { Project, ProjectId } from '@modelboard/shared';
import { ConflictError, InvalidInputError } from '../domain/errors.ts';
import { planProjectImport, snapshotTable, SNAPSHOT_TABLES } from '../domain/machine-snapshot.ts';
import type {
  IncomingProject,
  MachineSnapshot,
  ProjectImportPlan,
  SnapshotRow,
  SnapshotTableName,
} from '../domain/machine-snapshot.ts';
import { nextTabIndex } from '../domain/project.ts';
import type { Repositories } from '../domain/ports.ts';
import type { CoreDeps } from './deps.ts';

export interface MachineImportResult {
  projects: ProjectImportPlan[];
  counts: Record<string, number>;
  /** The machine's outbox seq the rows include; apply ops after it. */
  outboxSeq: number;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const same = (a: unknown, b: unknown): boolean => (a ?? null) === (b ?? null);

const jsonList = (value: unknown): string[] => {
  try {
    const parsed: unknown = JSON.parse(text(value));
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
};

const incomingOf = (row: SnapshotRow): IncomingProject => ({
  id: text(row['id']),
  path: text(row['path']),
  key: typeof row['key'] === 'string' ? row['key'] : null,
  remotes: jsonList(row['remotes']),
});

/** The last dotted segment of `path` when it sits right under `parentPath`. */
const segmentUnder = (parentPath: string, path: string | null): number | undefined => {
  if (path === null || !path.startsWith(`${parentPath}.`)) return undefined;
  const rest = path.slice(parentPath.length + 1);
  return /^\d+$/.test(rest) ? Number(rest) : undefined;
};

/** Task rows of the snapshot, parents before their children, then by number. */
const parentsFirst = (rows: readonly SnapshotRow[]): SnapshotRow[] => {
  const byId = new Map(rows.map((r) => [text(r['id']), r]));
  const depth = (row: SnapshotRow): number => {
    let d = 0;
    for (
      let parent = byId.get(text(row['parent_id']));
      parent && d <= rows.length;
      parent = byId.get(text(parent['parent_id']))
    ) {
      d += 1;
    }
    return d;
  };
  return rows
    .map((row) => ({ row, depth: depth(row) }))
    .sort(
      (a, b) =>
        a.depth - b.depth ||
        Number(a.row['number']) - Number(b.row['number']) ||
        text(a.row['id']).localeCompare(text(b.row['id'])),
    )
    .map((x) => x.row);
};

/**
 * Gives each task its place in the hub's numbering. A project that joins another's numbering
 * takes new numbers from that counter, sub-tasks keeping their segment under their parent; a
 * project with its own keeps them. A task whose key changes keeps the old one as an alias.
 */
const placeTasks = async (
  r: Repositories,
  rows: readonly SnapshotRow[],
  plans: ReadonlyMap<string, ProjectImportPlan>,
  keyOfNumbering: (projectId: string) => string,
): Promise<SnapshotRow[]> => {
  const old = new Map(rows.map((row) => [text(row['id']), row]));
  const placed = new Map<string, SnapshotRow>();
  const nextChild = new Map<string, number>();
  for (const row of parentsFirst(rows)) {
    const plan = plans.get(text(row['project_id']));
    if (!plan)
      throw new InvalidInputError(`Task ${text(row['id'])} belongs to no exported project`);
    const before = { number: Number(row['number']), path: (row['path'] as string | null) ?? null };
    const parentOld = old.get(text(row['parent_id']));
    const parent = placed.get(text(row['parent_id']));
    let number = before.number;
    let path = before.path;
    if (plan.numberingProjectId !== null) {
      if (!parent || !parentOld) {
        const taken = await r.projects.takeTaskNumber(plan.id as ProjectId);
        if (taken === undefined) throw new InvalidInputError(`Project ${plan.id} is not imported`);
        number = taken;
        path = String(taken);
      } else {
        const taken = await r.projects.takeSubtaskNumber(plan.id as ProjectId);
        if (taken === undefined) throw new InvalidInputError(`Project ${plan.id} is not imported`);
        number = taken;
        const parentId = text(parentOld['id']);
        let segment = segmentUnder(
          (parentOld['path'] as string | null) ?? String(parentOld['number']),
          before.path,
        );
        if (segment === undefined) {
          segment = nextChild.get(parentId) ?? Number(parentOld['next_child_number'] ?? 1);
          nextChild.set(parentId, segment + 1);
          parent['next_child_number'] = Math.max(Number(parent['next_child_number']), segment + 1);
        }
        path = childPath(text(parent['path']), segment);
      }
    }
    const was = taskKey(plan.oldKey ?? plan.key, before);
    const now = taskKey(
      plan.numberingProjectId === null ? plan.key : keyOfNumbering(plan.numberingProjectId),
      { number, path },
    );
    const aliases = jsonList(row['aliases']);
    placed.set(text(row['id']), {
      ...row,
      number,
      path,
      parent_id: parent ? row['parent_id'] : null,
      aliases: JSON.stringify(
        was === now
          ? aliases
          : [...new Set([was, ...aliases])].filter((a) => a !== now).slice(0, TASK_LABELS_MAX),
      ),
    });
  }
  // The caller's order is parents first.
  return parentsFirst(rows).map((row) => placed.get(text(row['id'])) ?? row);
};

/**
 * Checks that rows of the snapshot whose ids the hub already has are the same rows, and returns
 * those it does not have. A row that differs fails the import.
 */
const newRowsOf = async (
  r: Repositories,
  table: SnapshotTableName,
  rows: readonly SnapshotRow[],
): Promise<SnapshotRow[]> => {
  if (rows.length === 0) return [];
  const spec = snapshotTable(table);
  const idOf = (row: SnapshotRow): string => spec.key.map((k) => text(row[k])).join('\u0000');
  const stored = new Map((await r.snapshot.existing(table, rows)).map((row) => [idOf(row), row]));
  const fresh: SnapshotRow[] = [];
  for (const row of rows) {
    const have = stored.get(idOf(row));
    if (!have) {
      fresh.push(row);
    } else if (!spec.columns.every((c) => row[c] === undefined || same(row[c], have[c]))) {
      throw new ConflictError(
        table,
        idOf(row).replace('\u0000', ':'),
        'the hub has it with other content',
      );
    }
  }
  return fresh;
};

export const makeMachineImportUseCases = (
  { repos, tx, events }: Pick<CoreDeps, 'repos' | 'tx' | 'events'>,
  /** The hub's projects with the remotes of their folders (`ProjectUseCases.listProjects`). */
  listProjects: () => Promise<Project[]>,
) => {
  const withHubRemotes = async (r: Repositories): Promise<Project[]> => {
    const read = new Map((await listProjects()).map((p) => [p.id, p.remotes]));
    return (await r.projects.list()).map((p) => ({ ...p, remotes: read.get(p.id) ?? p.remotes }));
  };
  const ensureFree = (plan: readonly ProjectImportPlan[]): void => {
    const taken = plan.find((p) => p.pathTaken);
    if (taken) {
      throw new ConflictError('project', taken.id, `the hub has another project at ${taken.path}`);
    }
  };
  return {
    /** How `incoming` would land on the hub: keys, numbering and path clashes. */
    previewImport: async (
      machineId: string,
      incoming: readonly IncomingProject[],
    ): Promise<ProjectImportPlan[]> =>
      planProjectImport(machineId, incoming, await withHubRemotes(repos)),

    /**
     * Takes over what `snapshot` holds of machine `machineId`, in one transaction: a failed import
     * leaves nothing and a retry starts clean. Ids are kept; a row the hub already has with other
     * content fails the import. The hub's board slots for the machine then point at this
     * instance's rows, which are the imported ones.
     */
    importMachine: async (
      machineId: string,
      snapshot: MachineSnapshot,
    ): Promise<MachineImportResult> => {
      const hubRemotes = new Map((await listProjects()).map((p) => [p.id, p.remotes]));
      const { plan, projectIds } = await tx.run(async (r) => {
        const existing = (await r.projects.list()).map((p) => ({
          ...p,
          remotes: hubRemotes.get(p.id) ?? p.remotes,
        }));
        const incoming = snapshot.rows.projects;
        const plans = planProjectImport(machineId, incoming.map(incomingOf), existing);
        ensureFree(plans);
        const planById = new Map(plans.map((p) => [p.id, p]));
        const keyOf = (id: string): string => {
          const key = existing.find((p) => p.id === id)?.key ?? planById.get(id)?.key;
          if (key === undefined) throw new InvalidInputError(`Project ${id} has no key`);
          return key;
        };

        const have = new Set(
          (await r.snapshot.existing('projects', incoming)).map((p) => text(p['id'])),
        );
        let tab = await r.projects.maxTabIndex();
        const projects: SnapshotRow[] = [];
        for (const row of [...incoming].sort(
          (a, b) => Number(a['tab_index'] ?? 0) - Number(b['tab_index'] ?? 0),
        )) {
          const plan = planById.get(text(row['id']));
          if (!plan || have.has(plan.id)) continue;
          const open = Number(row['open']) === 1;
          if (open) tab = nextTabIndex(tab);
          projects.push({
            ...row,
            key: plan.key,
            color: row['color'] ?? null,
            numbering_project_id: plan.numberingProjectId,
            machine_id: machineId,
            remotes: JSON.stringify(incomingOf(row).remotes),
            tab_index: open ? tab : null,
          });
        }
        // A project the hub has already, such as the machine's, must be the same folder.
        for (const row of await r.snapshot.existing('projects', incoming)) {
          const given = incoming.find((p) => p['id'] === row['id']);
          if (given?.['path'] !== row['path'] || row['machine_id'] !== machineId) {
            throw new ConflictError('projects', text(row['id']), 'the hub has it elsewhere');
          }
        }
        await r.snapshot.insert('projects', projects);

        const rows = snapshot.rows;
        const insert = async (
          table: SnapshotTableName,
          fresh: readonly SnapshotRow[],
          selfRefs: readonly string[] = [],
        ): Promise<void> => {
          const ids = new Set(fresh.map((row) => text(row['id'])));
          // A reference to a row of the same table is set once all of them exist.
          await r.snapshot.insert(
            table,
            fresh.map((row) => ({
              ...row,
              ...Object.fromEntries(selfRefs.map((column) => [column, null])),
            })),
          );
          for (const column of selfRefs) {
            await r.snapshot.setColumn(
              table,
              column,
              fresh
                .filter((row) => ids.has(text(row[column])))
                .map((row) => ({ id: text(row['id']), value: row[column] })),
            );
          }
        };

        await insert('boards', await newRowsOf(r, 'boards', rows.boards));
        await insert('agents', await newRowsOf(r, 'agents', rows.agents), ['parent_agent_id']);
        await insert('board_items', await newRowsOf(r, 'board_items', rows.board_items));
        await insert('agent_sessions', await newRowsOf(r, 'agent_sessions', rows.agent_sessions));
        await insert('agent_marks', await newRowsOf(r, 'agent_marks', rows.agent_marks));

        const known = new Set(rows.tasks.map((t) => text(t['id'])));
        const placed = await placeTasks(
          r,
          (await newRowsOf(r, 'tasks', rows.tasks)).filter((t) => known.has(text(t['id']))),
          planById,
          keyOf,
        );
        await insert('tasks', placed, ['requester_id']);
        await insert(
          'task_dependencies',
          await newRowsOf(r, 'task_dependencies', rows.task_dependencies),
        );
        await insert('asks', await newRowsOf(r, 'asks', rows.asks));
        await insert('task_events', await newRowsOf(r, 'task_events', rows.task_events));
        await insert('task_catchups', await newRowsOf(r, 'task_catchups', rows.task_catchups));

        await r.boardSlots.clearMachine(machineId);
        const applied = await r.machineOutbox.appliedSeq(machineId);
        if (snapshot.header.outboxSeq > applied) {
          await r.machineOutbox.setAppliedSeq(machineId, snapshot.header.outboxSeq);
        }
        return { plan: plans, projectIds: plans.map((p) => p.id) };
      });
      for (const id of projectIds) {
        const project = await repos.projects.findById(id as ProjectId);
        if (project) events.publish(id as ProjectId, { type: 'project.upserted', project });
      }
      return {
        projects: plan,
        counts: Object.fromEntries(
          SNAPSHOT_TABLES.map((t) => [t.name, snapshot.rows[t.name].length]),
        ),
        outboxSeq: snapshot.header.outboxSeq,
      };
    },
  };
};

export type MachineImportUseCases = ReturnType<typeof makeMachineImportUseCases>;
