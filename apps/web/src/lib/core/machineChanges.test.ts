import type { MachineSummary } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { machineChanges, type MachineSeen } from './machineChanges.ts';

const machine = (id: string, patch: Partial<MachineSummary> = {}): MachineSummary => ({
  id,
  name: id,
  online: true,
  allowAgents: false,
  mode: 'instance',
  ...patch,
});
const seen = (list: MachineSummary[]) => new Map<string, MachineSeen>(list.map((m) => [m.id, m]));

it('lists new and returning machines, and those the hub now holds', () => {
  const first = [machine('mac'), machine('pi', { online: false })];
  expect(machineChanges(new Map(), first)).toMatchObject({ load: ['mac', 'pi'], held: [] });

  // The move ends while the Pi is away; when it returns its own listing isn't asked for.
  const moved = [machine('mac', { mode: 'runner' }), machine('pi', { online: false })];
  const changes = machineChanges(seen(first), moved);
  expect(changes).toMatchObject({ load: [], back: [], held: ['mac'], gone: [] });

  const back = [machine('mac', { mode: 'runner', online: false }), machine('pi')];
  expect(machineChanges(seen(moved), back)).toMatchObject({ load: ['pi'], held: [] });
  const heldBack = machineChanges(seen(back), [machine('mac', { mode: 'runner' })]);
  expect(heldBack.back.map((m) => m.id)).toEqual(['mac']);
  expect(heldBack).toMatchObject({ load: [], held: [], gone: ['pi'] });
});
