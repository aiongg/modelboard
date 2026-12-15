import { untildify } from '@modelboard/shared';
import type { DirEntry, MachineId } from '@modelboard/shared';
import type { CoreDeps } from './deps.ts';

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/';

/** Folders of a computer (`machineId`, or this one for null), for picking a project folder. */
export const makeFsUseCases = ({ ioOfMachine }: CoreDeps) => ({
  /** Subdirectories of `path` (default: home); `parent` is null at home so browsing stays inside. */
  listDirs: async (
    path: string | undefined,
    machineId: MachineId | null = null,
  ): Promise<{ path: string; parent: string | null; entries: DirEntry[] }> => {
    const { fs } = ioOfMachine(machineId);
    const home = await fs.home();
    const dir = await fs.realDir(untildify(path ?? '~', home));
    const entries = await fs.listDirs(dir);
    return { path: dir, parent: dir === home ? null : parentOf(dir), entries };
  },

  createDir: async (
    parent: string,
    name: string,
    machineId: MachineId | null = null,
  ): Promise<string> => {
    const { fs } = ioOfMachine(machineId);
    return fs.mkdir(await fs.realDir(untildify(parent, await fs.home())), name);
  },
});

export type FsUseCases = ReturnType<typeof makeFsUseCases>;
