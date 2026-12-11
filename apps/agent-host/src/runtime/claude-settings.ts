import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TranscriptRetention } from '@modelboard/shared';

/** Days Claude Code keeps session files when no setting says otherwise. */
export const DEFAULT_CLEANUP_PERIOD_DAYS = 30;

export const MANAGED_SETTINGS_PATH = '/etc/claude-code/managed-settings.json';

/** `cleanupPeriodDays` from a settings file; undefined when missing, unparsable or not a valid count. */
const readCleanupDays = async (path: string): Promise<number | undefined> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const days = (parsed as Record<string, unknown>)['cleanupPeriodDays'];
    return typeof days === 'number' && Number.isInteger(days) && days >= 1 ? days : undefined;
  } catch {
    return undefined;
  }
};

/**
 * How long Claude Code keeps session files in each config directory. Managed settings win over
 * the directory's own settings.json. No setting disables persistence (only a CLI flag does), so
 * `persisted` is always true.
 */
export const readTranscriptRetention = async (
  dirs: readonly { account: string | null; dir: string }[],
  managedPath: string = MANAGED_SETTINGS_PATH,
): Promise<TranscriptRetention[]> => {
  const managed = await readCleanupDays(managedPath);
  return Promise.all(
    dirs.map(async ({ account, dir }) => ({
      account,
      days:
        managed ??
        (await readCleanupDays(join(dir, 'settings.json'))) ??
        DEFAULT_CLEANUP_PERIOD_DAYS,
      persisted: true,
    })),
  );
};
