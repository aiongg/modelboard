import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  access,
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { constants, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { DirEntry, FileEntry, FileStat } from '@modelboard/shared';
import { InvalidInputError, NotFoundError, PathNotAllowedError } from '../domain/errors.ts';
import type { FileSystem } from '../domain/ports.ts';

const errorCode = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined;

const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP']);

/** Never listed in a file window: git's own data, and dependency and build folders. */
const NEVER_LISTED = new Set(['.git', 'node_modules', 'target']);

const GIT_TIMEOUT_MS = 5_000;

const isWithin = (root: string, path: string): boolean =>
  path === root || path.startsWith(`${root}/`);

/**
 * The names in `dir` that git ignores, asked in one `git check-ignore` run. None when `dir` is
 * not in a git repository or git fails.
 */
const gitIgnored = (dir: string, names: readonly string[]): Promise<Set<string>> =>
  new Promise((done) => {
    if (names.length === 0) {
      done(new Set());
      return;
    }
    const git = spawn('git', ['check-ignore', '-z', '--stdin'], {
      cwd: dir,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: GIT_TIMEOUT_MS,
    });
    const chunks: Buffer[] = [];
    git.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    git.on('error', () => {
      done(new Set());
    });
    git.on('close', (code) => {
      // 0: some ignored, 1: none; anything else (128: not a repository) counts as none.
      if (code !== 0) {
        done(new Set());
        return;
      }
      done(new Set(Buffer.concat(chunks).toString('utf8').split('\0').filter(Boolean)));
    });
    git.stdin.on('error', () => undefined);
    git.stdin.end(names.map((n) => `${n}\0`).join(''));
  });

const GIT_LIST_TIMEOUT_MS = 15_000;
const GIT_LIST_MAX_BUFFER = 256 * 1024 * 1024;

/** Files git lists in `dir` (tracked, plus untracked and not ignored); null when not a repository. */
const gitFiles = (dir: string): Promise<string[] | null> =>
  new Promise((done) => {
    execFile(
      'git',
      ['ls-files', '-z', '-c', '-o', '--exclude-standard'],
      { cwd: dir, timeout: GIT_LIST_TIMEOUT_MS, maxBuffer: GIT_LIST_MAX_BUFFER, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          done(null);
          return;
        }
        done([...new Set(stdout.split('\0').filter(Boolean))]);
      },
    );
  });

/**
 * The paths that are files now: git still lists deleted files, and symlinks that are broken or
 * lead outside `root` could not be opened.
 */
const existingFiles = async (root: string, paths: readonly string[]): Promise<string[]> => {
  const keep: boolean[] = [];
  const BATCH = 128;
  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH);
    keep.push(
      ...(await Promise.all(
        batch.map(async (path) => {
          try {
            const full = join(root, path);
            const info = await lstat(full);
            if (info.isFile()) return true;
            if (!info.isSymbolicLink()) return false;
            const target = await realpath(full);
            return isWithin(root, target) && (await stat(target)).isFile();
          } catch {
            return false;
          }
        }),
      )),
    );
  }
  return paths.filter((_, i) => keep[i]);
};

/** Up to `limit` files under `root`, breadth first, not following symlinks. */
const walkFiles = async (root: string, limit: number): Promise<string[]> => {
  const files: string[] = [];
  let level = [''];
  while (level.length > 0 && files.length < limit) {
    const next: string[] = [];
    for (const rel of level) {
      let dirents;
      try {
        dirents = await readdir(join(root, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      dirents.sort((a, b) => a.name.localeCompare(b.name));
      for (const d of dirents) {
        if (NEVER_LISTED.has(d.name)) continue;
        const path = rel === '' ? d.name : `${rel}/${d.name}`;
        if (d.isDirectory()) next.push(path);
        else if (d.isFile()) files.push(path);
        if (files.length >= limit) return files;
      }
    }
    level = next;
  }
  return files;
};

/** FileSystem on node:fs, confined to the home directory after resolving symlinks. */
export class NodeFileSystem implements FileSystem {
  readonly homeDir: string;

  constructor(homeDir: string) {
    this.homeDir = realpathSync(homeDir);
  }

  home(): Promise<string> {
    return Promise.resolve(this.homeDir);
  }

  #isInside(path: string): boolean {
    return path === this.homeDir || path.startsWith(`${this.homeDir}/`);
  }

  async realDir(path: string): Promise<string> {
    if (!isAbsolute(path)) throw new InvalidInputError(`${path} is not an absolute path`);
    // Check the path as written first, so nothing outside home is even probed.
    if (!this.#isInside(resolve(path))) throw new PathNotAllowedError(path);
    let real: string;
    try {
      real = await realpath(path);
      if (!(await stat(real)).isDirectory()) throw new NotFoundError('folder', path);
    } catch (err) {
      if (MISSING.has(errorCode(err) ?? '')) throw new NotFoundError('folder', path);
      throw err;
    }
    if (!this.#isInside(real)) throw new PathNotAllowedError(path);
    return real;
  }

  async listDirs(path: string): Promise<DirEntry[]> {
    const dir = await this.realDir(path);
    const dirents = await readdir(dir, { withFileTypes: true });
    const candidates = dirents.filter(
      (d) => !d.name.startsWith('.') && (d.isDirectory() || d.isSymbolicLink()),
    );
    const entries = await Promise.all(
      candidates.map(async (d): Promise<DirEntry | undefined> => {
        const entryPath = join(dir, d.name);
        if (d.isSymbolicLink()) {
          try {
            await this.realDir(entryPath);
          } catch {
            return undefined;
          }
        }
        return { name: d.name, path: entryPath, isGitRepo: await this.isGitRepo(entryPath) };
      }),
    );
    return entries
      .filter((e): e is DirEntry => e !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async mkdir(parent: string, name: string): Promise<string> {
    if (name.includes('/') || name === '.' || name === '..' || name === '') {
      throw new InvalidInputError(`${name} is not a valid folder name`);
    }
    const target = join(await this.realDir(parent), name);
    try {
      await mkdir(target);
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err;
    }
    return this.realDir(target);
  }

  async isGitRepo(path: string): Promise<boolean> {
    try {
      await access(join(path, '.git'));
      return true;
    } catch {
      return false;
    }
  }

  async gitRemoteUrls(path: string): Promise<string[]> {
    try {
      let gitDir = join(path, '.git');
      // A worktree's `.git` is a file naming its own directory; the remotes live in the main one.
      const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(gitDir, 'utf8').catch(() => ''));
      if (pointer?.[1]) {
        gitDir = resolve(path, pointer[1].trim());
        const common = await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '');
        if (common.trim() !== '') gitDir = resolve(gitDir, common.trim());
      }
      const config = await readFile(join(gitDir, 'config'), 'utf8');
      const urls: string[] = [];
      let inRemote = false;
      for (const line of config.split('\n')) {
        const section = /^\s*\[(.*)\]\s*$/.exec(line);
        if (section) inRemote = /^remote\s+"/.test(section[1] ?? '');
        else if (inRemote) {
          const url = /^\s*url\s*=\s*(.+?)\s*$/.exec(line);
          if (url?.[1]) urls.push(url[1]);
        }
      }
      return urls;
    } catch {
      return [];
    }
  }

  /** `path` inside `realRoot` resolved through symlinks, confined to `realRoot`. */
  async #resolveInside(realRoot: string, path: string): Promise<string> {
    const joined = resolve(realRoot, path);
    if (!isWithin(realRoot, joined)) throw new PathNotAllowedError(path, 'the project folder');
    let real: string;
    try {
      real = await realpath(joined);
    } catch (err) {
      if (MISSING.has(errorCode(err) ?? '')) throw new NotFoundError('file', path);
      throw err;
    }
    if (!isWithin(realRoot, real)) throw new PathNotAllowedError(path, 'the project folder');
    return real;
  }

  async statInside(root: string, path: string): Promise<FileStat & { realPath: string }> {
    const realPath = await this.#resolveInside(await this.realDir(root), path);
    const info = await stat(realPath);
    if (!info.isDirectory() && !info.isFile()) throw new NotFoundError('file', path);
    return {
      realPath,
      kind: info.isDirectory() ? 'dir' : 'file',
      size: info.isDirectory() ? 0 : info.size,
      mtime: Math.floor(info.mtimeMs),
    };
  }

  async listInside(root: string, path: string): Promise<FileEntry[]> {
    // The project folder itself must be inside home.
    const realRoot = await this.realDir(root);
    const dir = await this.#resolveInside(realRoot, path);
    let dirents;
    try {
      dirents = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (MISSING.has(errorCode(err) ?? '')) throw new NotFoundError('folder', path);
      throw err;
    }
    const candidates = dirents.filter((d) => !NEVER_LISTED.has(d.name));
    const ignored = await gitIgnored(
      dir,
      candidates.map((d) => d.name),
    );
    const entries = await Promise.all(
      candidates
        .filter((d) => !ignored.has(d.name))
        .map(async (d): Promise<FileEntry | undefined> => {
          const entryPath = join(dir, d.name);
          try {
            const target = d.isSymbolicLink() ? await realpath(entryPath) : entryPath;
            if (!isWithin(realRoot, target)) return undefined;
            const info = await stat(target);
            if (info.isDirectory()) return { name: d.name, kind: 'dir' };
            if (info.isFile()) return { name: d.name, kind: 'file', size: info.size };
          } catch {
            // Broken links and entries that vanished meanwhile are left out.
          }
          return undefined;
        }),
    );
    return entries
      .filter((e): e is FileEntry => e !== undefined)
      .sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1,
      );
  }

  async writeNewInside(root: string, path: string, data: Uint8Array): Promise<boolean> {
    const realRoot = await this.realDir(root);
    const segments = path.split('/');
    const name = segments.pop();
    if (name === undefined || name === '' || !isWithin(realRoot, resolve(realRoot, path))) {
      throw new PathNotAllowedError(path, 'the project folder');
    }
    // Each folder is checked after creating it, so a symlink can't lead the write outside.
    let dir = realRoot;
    for (const segment of segments) {
      const next = join(dir, segment);
      try {
        await mkdir(next);
      } catch (err) {
        if (errorCode(err) !== 'EEXIST') throw err;
      }
      dir = await realpath(next);
      if (!isWithin(realRoot, dir)) throw new PathNotAllowedError(path, 'the project folder');
      if (!(await stat(dir)).isDirectory()) throw new InvalidInputError(`${path} is not a folder`);
    }
    // Written aside, then linked into place: never half a file under the name, never a
    // replaced one (linking fails when the name exists, symlink or not).
    const target = join(dir, name);
    const temp = join(dir, `.${randomUUID()}.part`);
    await writeFile(temp, data, { flag: 'wx' });
    try {
      await link(temp, target);
      return true;
    } catch (err) {
      const code = errorCode(err);
      if (code === 'EEXIST') return false;
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV') throw err;
      // File systems without hard links: copying with EXCL still never replaces.
      try {
        await copyFile(temp, target, constants.COPYFILE_EXCL);
        return true;
      } catch (copyErr) {
        if (errorCode(copyErr) === 'EEXIST') return false;
        throw copyErr;
      }
    } finally {
      await rm(temp, { force: true });
    }
  }

  async listAll(root: string, max: number): Promise<{ paths: string[]; truncated: boolean }> {
    const realRoot = await this.realDir(root);
    const tracked = await gitFiles(realRoot);
    const all = tracked
      ? await existingFiles(realRoot, tracked)
      : await walkFiles(realRoot, max + 1);
    return { paths: all.slice(0, max), truncated: all.length > max };
  }

  async readHead(realPath: string, maxBytes: number): Promise<Uint8Array> {
    const handle = await open(realPath, 'r');
    try {
      const buffer = Buffer.alloc(maxBytes);
      const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }
}
