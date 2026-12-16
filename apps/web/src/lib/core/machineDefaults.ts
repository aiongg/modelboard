import type { Account, MachineId, ManagedAccount, ModelOption, Settings } from '@modelboard/shared';

/**
 * The settings new agents on a machine whose data the hub holds start with. The hub's settings
 * and accounts are not that machine's: new agents use the account the host picked for it while
 * `autoAccount` is on (`machineAccounts`), else follow its active account, and labels are its own. The hub's default model and effort apply where the machine offers them, else its first
 * model and that model's effort.
 */
export const heldMachineSettings = (
  hub: Settings,
  models: readonly ModelOption[],
  machine: MachineId,
): Settings => {
  const defaultAccount = hub.autoAccount ? (hub.machineAccounts[machine] ?? null) : null;
  const model = models.find((m) => m.id === hub.defaultModel) ?? models[0];
  if (model === undefined) return { ...hub, defaultAccount, accountLabels: {} };
  return {
    ...hub,
    defaultAccount,
    accountLabels: {},
    defaultModel: model.id,
    defaultEffort: model.efforts.includes(hub.defaultEffort)
      ? hub.defaultEffort
      : model.defaultEffort,
  };
};

/** A machine's account as the pickers list it, under its own name. */
export const pickerAccount = (account: ManagedAccount): Account => ({
  name: account.name,
  label: account.name,
  identity: account.email,
  signedIn: account.signedIn,
  active: account.active,
});
