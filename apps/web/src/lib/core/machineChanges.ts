import type { MachineId, MachineSummary } from '@modelboard/shared';

export type MachineSeen = Pick<MachineSummary, 'id' | 'online' | 'mode'>;

/** What changed between two readings of the hub's machine list, and what the app does about it. */
export interface MachineChanges {
  /** Machines that answer on their own, listed for the first time or back online: list their projects. */
  readonly load: readonly MachineId[];
  /** Back online since the last reading (any mode): send what waited for them. */
  readonly back: readonly MachineSummary[];
  /** Now in runner mode, and not at the last reading: their own listings and streams end. */
  readonly held: readonly MachineId[];
  /** No longer listed. */
  readonly gone: readonly MachineId[];
}

export const machineChanges = (
  before: ReadonlyMap<MachineId, MachineSeen>,
  list: readonly MachineSummary[],
): MachineChanges => {
  const load: MachineId[] = [];
  const back: MachineSummary[] = [];
  const held: MachineId[] = [];
  for (const machine of list) {
    const was = before.get(machine.id);
    const returned = was?.online === false && machine.online;
    if (returned) back.push(machine);
    if (machine.mode === 'runner') {
      if (was?.mode !== 'runner') held.push(machine.id);
    } else if (was === undefined || returned) {
      load.push(machine.id);
    }
  }
  const gone = [...before.keys()].filter((id) => !list.some((m) => m.id === id));
  return { load, back, held, gone };
};
