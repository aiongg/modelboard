import { z } from 'zod';
import { ProjectId } from './ids.ts';
import { Timestamp } from './timestamps.ts';

export const PATH_MAX = 4096;
export const AbsolutePath = z.string().min(1).max(PATH_MAX).startsWith('/');

/** A project's short name: 2–4 capital letters, unique among projects. Task keys read `MB-142`. */
export const ProjectKey = z.string().regex(/^[A-Z]{2,4}$/, {
  error: 'Project key must be 2 to 4 capital letters',
});
export type ProjectKey = z.infer<typeof ProjectKey>;

/** Names of the project colour palette; the web app maps each to a light and a dark value. */
export const PROJECT_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
] as const;
export const ProjectColor = z.enum(PROJECT_COLORS);
export type ProjectColor = z.infer<typeof ProjectColor>;

/**
 * A project from an earlier release (a machine not yet updated, a record saved in the browser)
 * has no key or colour; it reads with ones derived from its path.
 */
const withKeyAndColor = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value;
  const project = value as Record<string, unknown>;
  if (typeof project['path'] !== 'string') return value;
  const path = project['path'];
  let hash = 0;
  for (let i = 0; i < path.length; i++) hash = (hash * 31 + path.charCodeAt(i)) >>> 0;
  return {
    ...project,
    key: project['key'] ?? deriveProjectKey(path, []),
    color: project['color'] ?? PROJECT_COLORS[hash % PROJECT_COLORS.length],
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
    color: ProjectColor,
    open: z.boolean(),
    /** Tab position among open projects; null when closed. */
    tabIndex: z.number().int().min(0).nullable(),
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
