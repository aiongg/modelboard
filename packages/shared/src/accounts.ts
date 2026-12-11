import { z } from 'zod';
import { AccountName } from './agent.ts';
import { Timestamp } from './timestamps.ts';

/** What `claude-account add` accepts: lowercase letters, digits, `-` and `_`. */
export const NewAccountName = AccountName.max(32).regex(/^[a-z0-9][a-z0-9_-]*$/, {
  error: 'Account names are lowercase letters, digits, - and _',
});
export type NewAccountName = z.infer<typeof NewAccountName>;

export const ACCOUNT_LABEL_MAX = 60;
/** The name an account shows under, set by the user; the account's name when none is set. */
export const AccountLabel = z.string().trim().min(1).max(ACCOUNT_LABEL_MAX);

export const LOGIN_STATES = ['starting', 'waiting', 'checking', 'succeeded', 'failed'] as const;
/**
 * `starting`: the CLI has not printed the sign-in URL yet. `waiting`: the URL is known and the
 * login waits for the code the sign-in page gives. `checking`: the code was sent and the CLI is
 * exchanging it. The last two are final.
 */
export const LoginState = z.enum(LOGIN_STATES);
export type LoginState = z.infer<typeof LoginState>;

/** A sign-in of one account, running on the machine that holds the account. */
export const AccountLogin = z.object({
  state: LoginState,
  /** The sign-in page the user opens. */
  url: z.string().nullable(),
  /** Why it failed, from the CLI's own message; never contains the code. */
  error: z.string().nullable(),
  /** When a login still running is stopped. */
  expiresAt: Timestamp,
});
export type AccountLogin = z.infer<typeof AccountLogin>;

/** An account on the machine that answers, with its login state there. */
export const ManagedAccount = z.object({
  name: AccountName,
  /** Login email, when signed in or known from an earlier sign-in. */
  email: z.string().nullable(),
  /** The plan (`subscriptionType`, e.g. `max`); null when unknown. */
  plan: z.string().nullable(),
  /** Signed in on this machine; null when that can't be told. */
  signedIn: z.boolean().nullable(),
  /** The account `claude-account` reports as active, which new chats use without a default. */
  active: z.boolean(),
  /** The sign-in running for it, or the last one's result for a short while after it ended. */
  login: AccountLogin.nullable(),
});
export type ManagedAccount = z.infer<typeof ManagedAccount>;

/** GET /api/claude-accounts */
export const ManagedAccountsResponse = z.object({ accounts: z.array(ManagedAccount) });
export type ManagedAccountsResponse = z.infer<typeof ManagedAccountsResponse>;

/**
 * PUT /api/claude-accounts/:name (creates it, or answers with it when it exists),
 * POST /api/claude-accounts/:name/logout.
 */
export const ManagedAccountResponse = z.object({ account: ManagedAccount });
export type ManagedAccountResponse = z.infer<typeof ManagedAccountResponse>;

/**
 * POST /api/claude-accounts/:name/login starts a sign-in, or answers with the one running.
 * POST …/login/code sends the code and answers once the CLI has taken or refused it.
 */
export const AccountLoginResponse = z.object({ login: AccountLogin });
export type AccountLoginResponse = z.infer<typeof AccountLoginResponse>;

/** The code the sign-in page shows, pasted back by the user. */
export const LoginCode = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9#_.~+/=-]+$/, { error: 'That does not look like a sign-in code' });

/** POST /api/claude-accounts/:name/login/code */
export const SubmitLoginCodeInput = z.object({ code: LoginCode }).strict();
export type SubmitLoginCodeInput = z.infer<typeof SubmitLoginCodeInput>;
