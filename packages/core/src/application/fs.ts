import { untildify } from '@modelboard/shared';
import type { DirEntry } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/';

export const makeFsUseCases = ({ fs }: CoreDeps) => ({
  /** Subdirectories of `path` (default: home); `parent` is null at home so browsing stays inside. */
  listDirs: async (
    path: string | undefined,
  ): Promise<{ path: string; parent: string | null; entries: DirEntry[] }> => {
    const dir = await fs.realDir(untildify(path ?? '~', fs.homeDir));
    const entries = await fs.listDirs(dir);
    return { path: dir, parent: dir === fs.homeDir ? null : parentOf(dir), entries };
  },

  createDir: async (parent: string, name: string): Promise<string> =>
    fs.mkdir(await fs.realDir(untildify(parent, fs.homeDir)), name),
});

export type FsUseCases = ReturnType<typeof makeFsUseCases>;
