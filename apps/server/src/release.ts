import { realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

/**
 * The release this process runs: the name of its folder under `releases/` (deploy-local.sh
 * names each after its commit), or `dev` when it runs from a checkout.
 */
export const releaseId = (root = resolve(import.meta.dirname, '../../..')): string => {
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return 'dev';
  }
  return basename(dirname(real)) === 'releases' ? basename(real) : 'dev';
};
