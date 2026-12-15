import type { Account, ManagedAccount, ModelOption, Settings } from '@modelboard/shared';

/**
 * The settings new agents on a machine whose data the hub holds start with. The hub's settings
 * and accounts are not that machine's: new agents follow the active account there, and labels are
 * its own. The hub's default model and effort apply where the machine offers them, else its first
 * model and that model's effort.
 */
export const heldMachineSettings = (
  hub: Settings,
  models: readonly ModelOption[],
): Settings => {
  const model = models.find((m) => m.id === hub.defaultModel) ?? models[0];
  if (model === undefined) return { ...hub, defaultAccount: null, accountLabels: {} };
  return {
    ...hub,
    defaultAccount: null,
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
