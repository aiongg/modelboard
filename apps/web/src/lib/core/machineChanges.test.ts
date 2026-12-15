import type { MachineSummary } from '@modelboard/shared';
import { expect, it } from 'vitest';
import { machineChanges, type MachineSeen } from './machineChanges.ts';

const machine = (id: string, patch: Partial<MachineSummary> = {}): MachineSummary => ({
  id,
  name: id,
  online: true,
  allowAgents: false,
  mode: 'runner',
  ...patch,
});
const seen = (list: MachineSummary[]) => new Map<string, MachineSeen>(list.map((m) => [m.id, m]));

it('notices machines coming back online and machines the hub takes over', () => {
  const first = [machine('mac', { mode: 'moving' }), machine('pi', { online: false })];
  expect(machineChanges(new Map(), first)).toEqual({ back: [], held: ['pi'] });

  // The move ends while the Pi comes back.
  const next = [machine('mac'), machine('pi')];
  const changes = machineChanges(seen(first), next);
  expect(changes.back.map((m) => m.id)).toEqual(['pi']);
  expect(changes.held).toEqual(['mac']);

  expect(machineChanges(seen(next), next)).toEqual({ back: [], held: [] });
});
