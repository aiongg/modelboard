import { GithubRepo } from '@modelboard/shared';
import type { DiffFile, DiffStatus } from '@modelboard/shared';
import type { GitRange } from '../domain/ports.ts';

/**
 * The `owner/name` a remote URL points at: scp-like (`git@host:owner/name.git`), any `scheme://`
 * form, or a local path. The host is not checked, since SSH host aliases stand in for it.
 */
export const repoOfRemoteUrl = (url: string): string | null => {
  let path = url.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\/[^/]*(\/.*)?$/i.exec(path);
  if (withScheme) path = withScheme[1] ?? '';
  else {
    const scpLike = /^[^/:]+:(.*)$/.exec(path);
    if (scpLike) path = scpLike[1] ?? '';
  }
  const parts = path
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .split('/')
    .filter((p) => p !== '');
  const [owner, name] = parts.slice(-2);
  if (owner === undefined || name === undefined) return null;
  const repo = `${owner}/${name}`;
  return GithubRepo.safeParse(repo).success ? repo : null;
};

/** GitHub treats owner and repository names without regard to case. */
export const remoteIsRepo = (url: string, repo: string): boolean =>
  repoOfRemoteUrl(url)?.toLowerCase() === repo.toLowerCase();

/** Where a pull request's head and base are fetched to in the workspace's clone. */
export const pullRequestRange = (number: number): GitRange & { base: string; head: string } => ({
  base: `refs/modelboard/pr-base/${String(number)}`,
  head: `refs/modelboard/pr/${String(number)}`,
});

export interface PatchFile {
  file: DiffFile;
  /** The file's part of the diff, from its `diff --git` line on. */
  patch: string;
}

/** Undoes git's C-style quoting of paths with unusual characters. */
const unquote = (text: string): string => {
  if (!text.startsWith('"') || !text.endsWith('"') || text.length < 2) return text;
  const bytes: number[] = [];
  const body = text.slice(1, -1);
  const named: Record<string, number> = { n: 10, t: 9, r: 13, b: 8, f: 12, a: 7, v: 11 };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? '';
    if (ch !== '\\') {
      bytes.push(...new TextEncoder().encode(ch));
      continue;
    }
    const next = body[i + 1] ?? '';
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1, i + 4));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 3;
    } else {
      bytes.push(named[next] ?? next.charCodeAt(0));
      i += 1;
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
};

/** `a/path` or `b/path` from a `---`/`+++` line; null for `/dev/null`. */
const sidePath = (rest: string): string | null => {
  const path = unquote(rest.replace(/\t.*$/, ''));
  if (path === '/dev/null') return null;
  return /^[ab]\//.test(path) ? path.slice(2) : path;
};

/** The path of `diff --git a/x b/x` when both names are the same and unquoted. */
const headerPath = (line: string): string => {
  const rest = line.slice('diff --git '.length);
  const quoted = /^"(?:[^"\\]|\\.)*" "b\/((?:[^"\\]|\\.)*)"$/.exec(rest);
  if (quoted) return unquote(`"${quoted[1] ?? ''}"`);
  const half = (rest.length - 1) / 2;
  const b = rest.slice(half + 1);
  return b.startsWith('b/') ? b.slice(2) : b;
};

/**
 * Splits a unified diff as `gh pr diff` or `git diff` print it into files, with the status and
 * line counts `git diff --numstat` would give.
 */
export const parseUnifiedDiff = (text: string): PatchFile[] => {
  const files: PatchFile[] = [];
  let lines: string[] = [];
  let status: DiffStatus = 'M';
  let oldPath: string | null = null;
  let newPath: string | null = null;
  let fromHeader = '';
  let binary = false;
  let inHunks = false;
  let additions = 0;
  let deletions = 0;

  const finish = (): void => {
    if (lines.length === 0) return;
    while (lines.length > 1 && lines.at(-1) === '') lines.pop();
    const path = (status === 'D' ? oldPath : newPath) ?? newPath ?? oldPath ?? fromHeader;
    files.push({
      file: {
        path,
        oldPath: status === 'R' ? oldPath : null,
        status,
        additions: binary ? null : additions,
        deletions: binary ? null : deletions,
        binary,
      },
      patch: `${lines.join('\n')}\n`,
    });
  };

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      finish();
      lines = [line];
      status = 'M';
      oldPath = null;
      newPath = null;
      fromHeader = headerPath(line);
      binary = false;
      inHunks = false;
      additions = 0;
      deletions = 0;
      continue;
    }
    if (lines.length === 0) continue;
    lines.push(line);
    if (inHunks) {
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    } else if (line.startsWith('@@')) inHunks = true;
    else if (line.startsWith('new file mode')) status = 'A';
    else if (line.startsWith('deleted file mode')) status = 'D';
    else if (line.startsWith('rename from ')) {
      status = 'R';
      oldPath = unquote(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) newPath = unquote(line.slice('rename to '.length));
    else if (line.startsWith('copy to ')) {
      status = 'A';
      newPath = unquote(line.slice('copy to '.length));
    } else if (line.startsWith('--- ')) oldPath = sidePath(line.slice(4)) ?? oldPath;
    else if (line.startsWith('+++ ')) newPath = sidePath(line.slice(4)) ?? newPath;
    else if (line.startsWith('Binary files ') || line === 'GIT binary patch') binary = true;
  }
  finish();
  return files;
};

/**
 * The two sides of a file as far as its patch shows them: each hunk's header, then its context
 * and removed lines on one side, its context and added lines on the other.
 */
export const patchSides = (patch: string): { original: string; modified: string } => {
  const original: string[] = [];
  const modified: string[] = [];
  let inHunks = false;
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) {
      inHunks = true;
      original.push(line);
      modified.push(line);
    } else if (!inHunks) continue;
    else if (line.startsWith(' ')) {
      original.push(line.slice(1));
      modified.push(line.slice(1));
    } else if (line.startsWith('-')) original.push(line.slice(1));
    else if (line.startsWith('+')) modified.push(line.slice(1));
  }
  return { original: original.join('\n'), modified: modified.join('\n') };
};
