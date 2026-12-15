import { existsSync, readFileSync, realpathSync } from 'node:fs';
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
  /**
   * When its commit was made, in seconds since the epoch, from the `release-time` file that git
   * archive fills in. Later releases have later times. Null for `dev` and for releases built
   * before releases carried it.
   */
  time: number | null;
}

/** The commit time in a release folder's `release-time`, or null. */
export const readReleaseTime = (dir: string): number | null => {
  let text: string;
  try {
    text = readFileSync(join(dir, 'release-time'), 'utf8').trim();
  } catch {
    return null;
  }
  return /^\d{1,12}$/.test(text) ? Number(text) : null;
};

/** The release this process runs. */
export const currentRelease = (root = resolve(import.meta.dirname, '../../..')): Release => {
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return { id: 'dev', dir: root, installRoot: null, sourceArchive: null, time: null };
  }
  if (basename(dirname(real)) !== 'releases') {
    return { id: 'dev', dir: real, installRoot: null, sourceArchive: null, time: null };
  }
  return {
    id: basename(real),
    dir: real,
    installRoot: dirname(dirname(real)),
    sourceArchive: join(real, 'source.tar.gz'),
    time: readReleaseTime(real),
  };
};

/**
 * Whether the release runs as an install made by scripts/install.sh: install.env in the install
 * root, from which deploy-local.sh writes the launchd agents or systemd units that start the API
 * and the agent host again after they exit with a failure code. A checkout (`dev`) or a manual
 * deploy cannot count on that.
 */
export const runsAsInstalledService = (release: Release): boolean =>
  release.installRoot !== null && existsSync(join(release.installRoot, 'install.env'));
