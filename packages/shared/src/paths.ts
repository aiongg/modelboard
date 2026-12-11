const trimTrailingSlash = (path: string): string =>
  path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;

/** `/home/me/src/app` → `~/src/app` when `home` is `/home/me`. */
export const tildify = (path: string, home: string): string => {
  const h = trimTrailingSlash(home);
  if (path === h) return '~';
  if (path.startsWith(`${h}/`)) return `~${path.slice(h.length)}`;
  return path;
};

/** `~/src/app` → `/home/me/src/app`; other paths are returned unchanged. */
export const untildify = (path: string, home: string): string => {
  const h = trimTrailingSlash(home);
  if (path === '~') return h;
  if (path.startsWith('~/')) return `${h}${path.slice(1)}`;
  return path;
};

const segmentsOf = (path: string): string[] => path.split('/').filter((s) => s !== '');
const tail = (segments: readonly string[], count: number): string =>
  segments.slice(-count).join('/');

/**
 * Tab label per path: the shortest run of trailing path segments that no other path in the
 * list shares, e.g. `modelboard`, or `aiongg/modelboard` and `old/modelboard` when two collide.
 */
export const workspaceTabLabels = (paths: readonly string[]): Map<string, string> => {
  const unique = [...new Set(paths)];
  const segments = new Map(unique.map((p) => [p, segmentsOf(p)]));
  const labels = new Map<string, string>();
  for (const path of unique) {
    const mine = segments.get(path) ?? [];
    if (mine.length === 0) {
      labels.set(path, '/');
      continue;
    }
    let count = 1;
    const collides = (n: number): boolean =>
      unique.some(
        (other) => other !== path && tail(segments.get(other) ?? [], n) === tail(mine, n),
      );
    while (count < mine.length && collides(count)) count++;
    labels.set(path, tail(mine, count));
  }
  return labels;
};
