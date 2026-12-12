import type { Account, TranscriptRetention } from '@modelboard/shared';

/** Claude Code deleting chats sooner than this is worth a warning. */
export const RETENTION_WARN_BELOW_DAYS = 90;

export interface RetentionWarning {
  /** The machine's name; null for this instance. */
  machine: string | null;
  /** The account name; null for the default Claude config directory. */
  account: string | null;
  /** Shown to the user: the account's label, or "Default account", after the machine's name. */
  label: string;
  days: number;
  persisted: boolean;
}

/**
 * The config directories whose chat history Claude Code deletes early or never writes, on this
 * instance or on the machine named `machine`.
 */
export const retentionWarnings = (
  retention: readonly TranscriptRetention[],
  accounts: readonly Account[],
  machine: string | null = null,
): RetentionWarning[] =>
  retention
    .filter((r) => !r.persisted || r.days < RETENTION_WARN_BELOW_DAYS)
    .map((r) => {
      const label =
        r.account === null
          ? 'Default account'
          : (accounts.find((a) => a.name === r.account)?.label ?? r.account);
      return {
        machine,
        account: r.account,
        label: machine === null ? label : `${machine}, ${label}`,
        days: r.days,
        persisted: r.persisted,
      };
    });
