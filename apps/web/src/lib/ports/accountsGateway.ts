import type { AccountLogin, MachineId, ManagedAccount } from '@modelboard/shared';

/**
 * The Claude accounts of one instance and their sign-in there. `machine` names the instance;
 * `null` is this one. Every call is safe to repeat. Rejects with `GatewayError`.
 */
export interface AccountsGateway {
  list(machine: MachineId | null): Promise<ManagedAccount[]>;
  /** Creates the account, or answers with it when it exists. */
  add(machine: MachineId | null, name: string): Promise<ManagedAccount>;
  /** Starts a sign-in, or answers with the one running. */
  startLogin(machine: MachineId | null, name: string): Promise<AccountLogin>;
  /** Answers once the CLI has taken or refused the code. */
  submitCode(machine: MachineId | null, name: string, code: string): Promise<AccountLogin>;
  cancelLogin(machine: MachineId | null, name: string): Promise<void>;
  logout(machine: MachineId | null, name: string): Promise<ManagedAccount>;
}
