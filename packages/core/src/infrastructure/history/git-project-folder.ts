import { readFile, stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { HistoryProjectFolder } from '../../domain/transcript-index.ts';

const WORKTREES = '/.claude/worktrees/';

const statOf = (p: string): Promise<Stats | null> => stat(p).catch(() => null);

/**
 * The main work tree of a linked worktree: its .git file names its git dir, whose commondir
 * leads to the main repository's .git. Null for a bare repository or anything unreadable.
 */
const mainWorktree = async (dotgit: string): Promise<string | null> => {
  try {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotgit, 'utf8'));
    if (!m?.[1]) return null;
    const gitdir = resolve(dirname(dotgit), m[1]);
    const common = resolve(gitdir, (await readFile(join(gitdir, 'commondir'), 'utf8')).trim());
    return basename(common) === '.git' ? dirname(common) : null;
  } catch {
    return null;
  }
};

/**
 * Folds working directories into projects, remembered for the life of the process:
 * 1. a cwd under /.claude/worktrees/ belongs to the folder before it (most of those worktrees
 *    are gone from disk later, so this needs no folder);
 * 2. a cwd in a linked git worktree belongs to the repository's main work tree;
 * 3. anything else is its own project.
 */
export class GitHistoryProjectFolder implements HistoryProjectFolder {
  readonly #folds = new Map<string, Promise<string>>();

  fold(cwd: string): Promise<string> {
    let f = this.#folds.get(cwd);
    if (!f) {
      f = this.#fold(cwd);
      this.#folds.set(cwd, f);
    }
    return f;
  }

  async #fold(cwd: string): Promise<string> {
    const i = cwd.indexOf(WORKTREES);
    if (i > 0) return cwd.slice(0, i);
    for (let d = cwd; ; d = dirname(d)) {
      const st = await statOf(join(d, '.git'));
      if (st) {
        const main = st.isFile() ? await mainWorktree(join(d, '.git')) : null;
        return main && main !== d ? main : cwd;
      }
      if (dirname(d) === d) return cwd;
    }
  }
}
