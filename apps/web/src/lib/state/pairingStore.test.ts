import type { MachineSummary } from '@modelboard/shared';
import { expect, it, vi } from 'vitest';
import { GatewayError } from '../ports/errors.ts';
import type { MachineGateway } from '../ports/machines.ts';
import { MachinesStore } from './machinesStore.svelte.ts';
import { PairingStore } from './pairingStore.svelte.ts';

const machine = (id: string, online = true): MachineSummary => ({ id, name: id, online });

const setup = (initial: MachineSummary[]) => {
  let list = initial;
  const gateway: MachineGateway = {
    list: () => Promise.resolve(list),
    remove: vi.fn((id: string) => {
      list = list.filter((m) => m.id !== id);
      return Promise.resolve();
    }),
    createPairingCode: () =>
      Promise.resolve({ code: 'ABCD-EFGH', expiresAt: '2030-01-01T00:00:00.000Z' }),
  };
  const machines = new MachinesStore(gateway);
  return {
    gateway,
    machines,
    pairing: new PairingStore(gateway, machines),
    set: (l: MachineSummary[]) => (list = l),
  };
};

it('shows connected when a machine appears that was not there when the code was made', async () => {
  const { pairing, set } = setup([machine('old')]);
  await pairing.start();
  expect(pairing.code?.code).toBe('ABCD-EFGH');
  await pairing.refresh();
  expect(pairing.connected).toBeNull();
  set([machine('old'), machine('new')]);
  await pairing.refresh();
  expect(pairing.connected?.id).toBe('new');
  expect(pairing.code).toBeNull();
});

it('does not make a code when the machine list cannot be read', async () => {
  const gateway: MachineGateway = {
    list: () => Promise.reject(new GatewayError('offline', true)),
    remove: () => Promise.resolve(),
    createPairingCode: vi.fn(),
  };
  const pairing = new PairingStore(gateway, new MachinesStore(gateway));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await pairing.start();
  expect(pairing.code).toBeNull();
  expect(pairing.error).not.toBeNull();
  expect(gateway.createPairingCode).not.toHaveBeenCalled();
});

it('keeps a machine in the list when removing it fails', async () => {
  const { gateway, machines } = setup([machine('a'), machine('b')]);
  await machines.load();
  vi.mocked(gateway.remove).mockRejectedValueOnce(new GatewayError('Hub unreachable', true));
  expect(await machines.remove('a')).toBe(false);
  expect(machines.list.map((m) => m.id)).toEqual(['a', 'b']);
  expect(machines.error).toBe('Hub unreachable');
  expect(await machines.remove('a')).toBe(true);
  expect(machines.list.map((m) => m.id)).toEqual(['b']);
});
