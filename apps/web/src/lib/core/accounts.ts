import type { Account } from '@modelboard/shared';

export interface AccountChoice {
  /** Null: the agent follows whichever account is active. */
  value: string | null;
  label: string;
  detail: string | null;
  signedOut: boolean;
  /** Whether to show the plan usage of `value`. */
  showUsage: boolean;
}

/**
 * The rows of the account list. "Active account" points at one of the named rows, so it shows
 * no plan usage of its own while that row is listed. With `followActive` off it is left out
 * while there are named rows to pick.
 */
export const accountChoices = (
  accounts: readonly Account[],
  followActive = true,
): AccountChoice[] => {
  const active = accounts.find((a) => a.active);
  return [
    ...(followActive || accounts.length === 0
      ? [
          {
            value: null,
            label: 'Active account',
            detail: active?.label ?? null,
            signedOut: false,
            showUsage: active === undefined,
          },
        ]
      : []),
    ...accounts.map((a) => ({
      value: a.name,
      label: a.label,
      detail: a.identity,
      signedOut: a.signedIn === false,
      showUsage: true,
    })),
  ];
};

/** The label of the account an agent uses (the active one's when it follows it); '' if unknown. */
export const accountLabel = (accounts: readonly Account[], account: string | null): string => {
  const name = account ?? accounts.find((a) => a.active)?.name;
  return accounts.find((a) => a.name === name)?.label ?? name ?? '';
};
