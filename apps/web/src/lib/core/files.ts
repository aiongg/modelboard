import { fileName } from '@modelboard/shared';

export interface PathCrumb {
  /** Shown text: the workspace folder's name for the root. */
  name: string;
  path: string;
}

/** The folders leading to `path`, then `path` itself, each with the path it opens. */
export const pathCrumbs = (path: string, rootName: string): PathCrumb[] => {
  const crumbs: PathCrumb[] = [{ name: rootName, path: '' }];
  if (path === '') return crumbs;
  let at = '';
  for (const segment of path.split('/')) {
    at = at === '' ? segment : `${at}/${segment}`;
    crumbs.push({ name: segment, path: at });
  }
  return crumbs;
};

/** What a window titles a path with: its last segment, or the workspace folder's name. */
export const fileTitle = (path: string, rootName: string): string => fileName(path) || rootName;

/** The first `count` lines of a text, for a preview. */
export const firstLines = (text: string, count: number): string => {
  let end = -1;
  for (let i = 0; i < count; i++) {
    end = text.indexOf('\n', end + 1);
    if (end === -1) return text;
  }
  return text.slice(0, end);
};

/** A byte count as people read it: 512 B, 3.4 KB, 12 MB. */
export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : String(Math.round(value))} ${units[unit] ?? 'GB'}`;
};
