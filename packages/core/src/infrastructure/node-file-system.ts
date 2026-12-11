import { access, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { DirEntry } from '@modelboard/shared';
import { InvalidInputError, NotFoundError, PathNotAllowedError } from '../domain/errors.ts';
import type { FileSystem } from '../domain/ports.ts';

const errorCode = (err: unknown): string | undefined =>
  typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : undefined;

const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP']);

/** FileSystem on node:fs, confined to the home directory after resolving symlinks. */
export class NodeFileSystem implements FileSystem {
  readonly homeDir: string;

  constructor(homeDir: string) {
    this.homeDir = realpathSync(homeDir);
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
}
