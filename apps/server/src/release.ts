import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export interface Release {
  /**
   * The name of its folder under `releases/` (deploy-local.sh names each after its commit), or
   * `dev` when it runs from a checkout.
   */
  id: string;
  /** Its folder: a release folder, or the checkout. */
  dir: string;
  /** The folder holding `releases/` and `current` (MODELBOARD_HOME); null for `dev`. */
  installRoot: string | null;
  /** The source archive it was built from, which a hub serves to its machines; null for `dev`. */
  sourceArchive: string | null;
}

/** The release this process runs. */
export const currentRelease = (root = resolve(import.meta.dirname, '../../..')): Release => {
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return { id: 'dev', dir: root, installRoot: null, sourceArchive: null };
  }
  if (basename(dirname(real)) !== 'releases') {
    return { id: 'dev', dir: real, installRoot: null, sourceArchive: null };
  }
  return {
    id: basename(real),
    dir: real,
    installRoot: dirname(dirname(real)),
    sourceArchive: join(real, 'source.tar.gz'),
  };
};
