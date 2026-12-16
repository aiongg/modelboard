import type { MachineId, MachineSummary } from '@modelboard/shared';

export type MachineSeen = Pick<MachineSummary, 'id' | 'online' | 'mode'>;

/** What changed between two readings of the hub's machine list, and what the app does about it. */
export interface MachineChanges {
  /** Back online since the last reading: send what waited for them. */
  readonly back: readonly MachineSummary[];
  /** Now in runner mode, and not at the last reading: the hub's listings carry their projects. */
  readonly held: readonly MachineId[];
}

export const machineChanges = (
  before: ReadonlyMap<MachineId, MachineSeen>,
  list: readonly MachineSummary[],
): MachineChanges => {
  const back: MachineSummary[] = [];
  const held: MachineId[] = [];
  for (const machine of list) {
    const was = before.get(machine.id);
    if (was?.online === false && machine.online) back.push(machine);
    if (machine.mode === 'runner' && was?.mode !== 'runner') held.push(machine.id);
  }
  return { back, held };
};
