import { z } from 'zod';
import { MachineId, ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const PATH_MAX = 4096;
export const AbsolutePath = z.string().min(1).max(PATH_MAX).startsWith('/');

/** A project's short name: 2–4 capital letters, unique among projects. Task keys read `MB-142`. */
export const ProjectKey = z.string().regex(/^[A-Z]{2,4}$/, {
  error: 'Project key must be 2 to 4 capital letters',
});
export type ProjectKey = z.infer<typeof ProjectKey>;

/**
 * Names of the project colour palette; the web app maps each to a light and a dark value. New
 * names go at the end: the order decides `pickProjectColor` and colours derived from a path.
 */
export const PROJECT_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
  'indigo',
  'cyan',
  'lime',
  'gray',
  'brown',
  'slate',
  'fuchsia',
  'rose',
] as const;
export const ProjectColor = z.enum(PROJECT_COLORS);
export type ProjectColor = z.infer<typeof ProjectColor>;

/** Releases before the palette grew know only these eight, the start of `PROJECT_COLORS`. */
const FIRST_PALETTE_SIZE = 8;

export const isProjectColor = (value: unknown): value is ProjectColor =>
  ProjectColor.safeParse(value).success;

/**
 * A project from an earlier release (a machine not yet updated, a record saved in the browser)
 * has no key or colour, and one from a later release may have a colour this one doesn't know; it
 * reads with ones derived from its path. Derived colours come from the first palette, so they
 * match what earlier releases derive.
 */
const withKeyAndColor = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value;
  const project = value as Record<string, unknown>;
  if (typeof project['path'] !== 'string') return value;
  const path = project['path'];
  let hash = 0;
  for (let i = 0; i < path.length; i++) hash = (hash * 31 + path.charCodeAt(i)) >>> 0;
  const key = project['key'] ?? deriveProjectKey(path, []);
  return {
    ...project,
    key,
    taskKey: project['taskKey'] ?? key,
    color: isProjectColor(project['color'])
      ? project['color']
      : PROJECT_COLORS[hash % FIRST_PALETTE_SIZE],
  };
};

/** A folder on the box with exactly one board. Projects persist; `open` only controls the tab. */
export const Project = z.preprocess(
  withKeyAndColor,
  z.object({
    id: ProjectId,
    /** Absolute real path (symlinks resolved); the project's identity. */
    path: AbsolutePath,
    key: ProjectKey,
    /**
     * The project whose key and counters this project's tasks use (another folder of the same
     * repo); null when it numbers its own.
     */
    numberingProjectId: ProjectId.nullable().default(null),
    /** The key in this project's task keys: the numbering project's, else its own. */
    taskKey: ProjectKey,
    color: ProjectColor,
    /**
     * Normalized git remotes of the folder (`normalizeRemote`), read when the project is
     * listed; empty for a folder without a remote and for a machine of an earlier release.
     */
    remotes: z.array(z.string().max(512)).max(32).default([]),
    /** The paired machine whose folder this is; null for this computer's own. */
    machineId: MachineId.nullable().default(null),
    open: z.boolean(),
    /** Tab position among open projects; null when closed. */
    tabIndex: z.number().int().min(0).nullable(),
    /**
     * When the owner deleted the project this folder belongs to: it shows nowhere, but its tasks,
     * chats and search entries stay. Opening the folder again clears it. Defaults to null
     * because workers on an earlier release send projects without it.
     */
    deletedAt: Timestamp.nullable().default(null),
    createdAt: Timestamp,
    lastOpenedAt: Timestamp,
  }),
);
export type Project = z.infer<typeof Project>;

/** Open projects in tab order. */
export const openTabs = (projects: Iterable<Project>): Project[] =>
  [...projects]
    .filter((w) => w.open)
    .sort(
      (a, b) =>
        (a.tabIndex ?? Number.MAX_SAFE_INTEGER) - (b.tabIndex ?? Number.MAX_SAFE_INTEGER) ||
        a.lastOpenedAt.localeCompare(b.lastOpenedAt),
    );

/**
 * The open tabs, renumbered from 0, with `id` moved to position `index` (clamped to the ends).
 * Empty when `id` has no open tab.
 */
export const moveTab = (projects: Iterable<Project>, id: ProjectId, index: number): Project[] => {
  const tabs = openTabs(projects);
  const moved = tabs.find((w) => w.id === id);
  if (!moved) return [];
  const order = tabs.filter((w) => w !== moved);
  order.splice(index, 0, moved);
  return order.map((w, tabIndex) => ({ ...w, tabIndex }));
};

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
export const deriveProjectKey = (path: string, taken: Iterable<string>): ProjectKey => {
  const used = new Set(taken);
  const name = path.replace(/\/+$/, '').split('/').pop() ?? '';
  for (const key of keyCandidates(name)) {
    if (key.length >= 2 && key.length <= 4 && !used.has(key)) return key;
  }
  throw new Error('No free project key');
};

/** The palette colour fewest of `used` have, earliest in the palette on a tie. */
export const pickProjectColor = (used: Iterable<ProjectColor>): ProjectColor => {
  const counts = new Map<ProjectColor, number>(PROJECT_COLORS.map((c) => [c, 0]));
  for (const color of used) counts.set(color, (counts.get(color) ?? 0) + 1);
  let best: ProjectColor = PROJECT_COLORS[0];
  for (const color of PROJECT_COLORS) {
    if ((counts.get(color) ?? 0) < (counts.get(best) ?? 0)) best = color;
  }
  return best;
};

/**
 * A git remote url as `host/owner/name`, lower case, so the same repository matches however it
 * is spelled: `git@github.com:Org/Repo.git`, `https://user@github.com/org/repo/` and
 * `ssh://git@github.com:22/org/repo.git` all give `github.com/org/repo`. Null for a url that
 * names no host and path (a local path or an empty string).
 */
export const normalizeRemote = (url: string): string | null => {
  let rest = url.trim();
  if (rest === '') return null;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(rest);
  if (scheme) {
    rest = rest.slice(scheme[0].length);
  } else if (!/^[^/@\s]+@[^/:\s]+:/.test(rest) && !/^[^/\s]+:(?!\/)/.test(rest)) {
    return null;
  }
  rest = rest.replace(/^[^/@]*@/, '');
  // scp form `host:owner/name`; a url's `host:port/path` keeps no port.
  rest = rest.replace(/^([^/:]+)(?::\d+)?[:/]/, '$1/');
  rest = rest
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  const parts = rest.split('/');
  return parts.length >= 3 && parts.every((part) => part !== '') ? rest : null;
};

/** A manual link: the project joins `target`'s group, or `'separate'` leaves its automatic group. */
export const ProjectLink = z.union([ProjectId, z.literal('separate')]);
export type ProjectLink = z.infer<typeof ProjectLink>;

export interface ProjectGroup {
  /** The project whose name, key and colour the group shows. */
  readonly primary: ProjectId;
  /** Every member, primary first. */
  readonly members: readonly ProjectId[];
}

/**
 * Puts projects into groups: folders that share a normalized remote, plus manual links.
 * A project linked to a target joins the target's group (a chain follows to its end); one
 * linked `'separate'` stays alone. A link whose target is unknown is ignored. The primary is
 * the manual target, else the first of `preferred` in the group, else the oldest project.
 * Returns each project's group, keyed by member.
 */
export const groupProjects = (
  projects: readonly Pick<Project, 'id' | 'remotes' | 'createdAt'>[],
  links: Readonly<Record<string, ProjectLink | undefined>>,
  preferred: ReadonlySet<ProjectId> = new Set(),
): Map<ProjectId, ProjectGroup> => {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const parent = new Map<ProjectId, ProjectId>(projects.map((p) => [p.id, p.id]));
  const find = (id: ProjectId): ProjectId => {
    let root = id;
    for (
      let next = parent.get(root);
      next !== undefined && next !== root;
      next = parent.get(root)
    ) {
      root = next;
    }
    parent.set(id, root);
    return root;
  };
  const union = (a: ProjectId, b: ProjectId) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const separate = (id: ProjectId) => links[id] === 'separate';
  const owner = new Map<string, ProjectId>();
  for (const p of projects) {
    if (separate(p.id)) continue;
    for (const remote of p.remotes) {
      const first = owner.get(remote);
      if (first === undefined) owner.set(remote, p.id);
      else union(first, p.id);
    }
  }
  const targets = new Set<ProjectId>();
  for (const p of projects) {
    const link = links[p.id];
    if (link === undefined || link === 'separate' || !byId.has(link) || link === p.id) continue;
    union(p.id, link);
    targets.add(link);
  }
  const buckets = new Map<ProjectId, ProjectId[]>();
  for (const p of projects) {
    const root = find(p.id);
    buckets.set(root, [...(buckets.get(root) ?? []), p.id]);
  }
  const groups = new Map<ProjectId, ProjectGroup>();
  for (const ids of buckets.values()) {
    const rank = (id: ProjectId): [number, number, string, string] => [
      // A target that is itself linked onward is not the end of its chain.
      targets.has(id) && !(links[id] && links[id] !== 'separate') ? 0 : 1,
      preferred.has(id) ? 0 : 1,
      byId.get(id)?.createdAt ?? '',
      id,
    ];
    const members = [...ids].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return (
        ra[0] - rb[0] || ra[1] - rb[1] || ra[2].localeCompare(rb[2]) || ra[3].localeCompare(rb[3])
      );
    });
    const primary = members[0];
    if (primary === undefined) continue;
    const group: ProjectGroup = { primary, members };
    for (const id of ids) groups.set(id, group);
  }
  return groups;
};
