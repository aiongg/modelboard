import type { Workspace } from '@modelboard/shared';
import type { MachinesStore } from '../lib/state/machinesStore.svelte.ts';
import type { WorkspacesStore } from '../lib/state/workspacesStore.svelte.ts';

/** The name of the other machine a workspace lives on, and whether it can be reached. */
export const workspaceMachine = (
  workspaces: WorkspacesStore,
  machines: MachinesStore,
  workspace: Pick<Workspace, 'id'>,
): { machine: string | null; offline: boolean } => {
  const id = workspaces.machineOf(workspace.id);
  if (id === null) return { machine: null, offline: false };
  const machine = machines.get(id);
  return { machine: machine?.name ?? id, offline: machines.loaded && machine?.online !== true };
};
