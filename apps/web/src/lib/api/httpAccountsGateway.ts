import {
  AccountLoginResponse,
  apiPaths,
  ManagedAccountResponse,
  ManagedAccountsResponse,
} from '@modelboard/shared';
import type { AccountsGateway } from '../ports/accountsGateway.ts';
import type { HttpClient } from './httpClient.ts';

/** `http` needs a timeout of half a minute or more: sending a code waits for the CLI. */
export const createHttpAccountsGateway = (http: HttpClient): AccountsGateway => ({
  async list(machine) {
    return (await http.on(machine).get(apiPaths.claudeAccounts(), ManagedAccountsResponse))
      .accounts;
  },
  async add(machine, name) {
    return (await http.on(machine).put(apiPaths.claudeAccount(name), {}, ManagedAccountResponse))
      .account;
  },
  async startLogin(machine, name) {
    return (
      await http.on(machine).post(apiPaths.claudeAccountLogin(name), {}, AccountLoginResponse)
    ).login;
  },
  async submitCode(machine, name, code) {
    return (
      await http
        .on(machine)
        .post(apiPaths.claudeAccountLoginCode(name), { code }, AccountLoginResponse)
    ).login;
  },
  async cancelLogin(machine, name) {
    await http.on(machine).delete(apiPaths.claudeAccountLogin(name));
  },
  async logout(machine, name) {
    return (
      await http.on(machine).post(apiPaths.claudeAccountLogout(name), {}, ManagedAccountResponse)
    ).account;
  },
});
