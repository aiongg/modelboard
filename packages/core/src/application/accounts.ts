import { AccountName } from '@modelboard/shared';
import type { Account, AccountLogin, ManagedAccount } from '@modelboard/shared';
import { NotFoundError } from '../domain/errors.ts';
import type {
  AccountAdmin,
  AccountAuth,
  AccountDirectory,
  AccountLogins,
} from '../domain/ports.ts';

export interface AccountDeps {
  accounts: AccountDirectory & AccountAdmin;
  auth: AccountAuth;
  logins: AccountLogins;
}

/**
 * The Claude accounts of this machine and their sign-in here. Display names and the default
 * account are settings (`accountLabels`, `defaultAccount`).
 */
export const makeAccountUseCases = ({ accounts, auth, logins }: AccountDeps) => {
  const dirOf = (name: string): Promise<string> => {
    if (!AccountName.safeParse(name).success) throw new NotFoundError('account', name);
    return accounts.configDir(name);
  };

  const manage = async (account: Account): Promise<ManagedAccount> => {
    const dir = await accounts.configDir(account.name).catch(() => null);
    const status = dir === null ? null : await auth.status(dir);
    return {
      name: account.name,
      email: status === null ? account.identity : status.email,
      plan: status?.plan ?? null,
      signedIn: status?.loggedIn ?? account.signedIn,
      active: account.active,
      login: logins.current(account.name),
    };
  };

  const one = async (name: string): Promise<ManagedAccount> => {
    const account = (await accounts.list()).find((a) => a.name === name);
    if (account === undefined) throw new NotFoundError('account', name);
    return manage(account);
  };

  /** After a sign-in or sign-out: the next listing asks the CLI again. */
  const changed = (dir: string): void => {
    auth.forget(dir);
    accounts.refresh();
  };

  return {
    list: async (): Promise<ManagedAccount[]> =>
      Promise.all((await accounts.list()).map(manage)),

    /** Creates the account (safe to repeat) and answers with it. */
    add: async (name: string): Promise<ManagedAccount> => {
      await accounts.add(name);
      return one(name);
    },

    /** Starts a sign-in, or answers with the one running for the account. */
    startLogin: async (name: string): Promise<AccountLogin> =>
      logins.start(name, await dirOf(name)),

    /** Answers once the CLI has taken or refused the code; a repeat reads the same outcome. */
    submitLoginCode: async (name: string, code: string): Promise<AccountLogin> => {
      const dir = await dirOf(name);
      const login = await logins.submit(name, code);
      if (login.state === 'succeeded') changed(dir);
      return login;
    },

    cancelLogin: (name: string): void => {
      logins.cancel(name);
    },

    logout: async (name: string): Promise<ManagedAccount> => {
      const dir = await dirOf(name);
      logins.cancel(name);
      try {
        await auth.logout(dir);
      } finally {
        changed(dir);
      }
      return one(name);
    },
  };
};

export type AccountUseCases = ReturnType<typeof makeAccountUseCases>;
